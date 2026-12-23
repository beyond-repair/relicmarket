import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { blobPublicBaseFromEnv, resolveMediaUrl } from '../media-url'
import { AppError } from './errors'
import { id } from './util'

const IMAGE_LIMIT = 4_000_000
const VIDEO_LIMIT = 4_000_000
const DOC_LIMIT = 4_000_000

export function detectUpload(bytes: Buffer, declaredType: string): { kind: 'image' | 'video' | 'document'; contentType: string } | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { kind: 'image', contentType: 'image/jpeg' }
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { kind: 'image', contentType: 'image/png' }
  }
  const gif = bytes.subarray(0, 6).toString('ascii')
  if (gif === 'GIF87a' || gif === 'GIF89a') return { kind: 'image', contentType: 'image/gif' }
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { kind: 'image', contentType: 'image/webp' }
  }
  if (bytes.subarray(0, 5).toString('ascii') === '%PDF-') return { kind: 'document', contentType: 'application/pdf' }
  if (bytes.length > 12 && bytes.subarray(4, 8).toString('ascii') === 'ftyp') return { kind: 'video', contentType: 'video/mp4' }
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { kind: 'video', contentType: 'video/webm' }
  }
  void declaredType
  return null
}

export function assertUploadSize(kind: 'image' | 'video' | 'document', byteSize: number): void {
  const limit = kind === 'image' ? IMAGE_LIMIT : kind === 'video' ? VIDEO_LIMIT : DOC_LIMIT
  if (byteSize <= 0 || byteSize > limit) {
    throw new AppError('file_too_large', `Files of this type must be under ${Math.floor(limit / 1_000_000)} MB.`, 413)
  }
}

function safeKey(key: string): string {
  if (key.includes('..') || key.startsWith('/') || key.includes('\\')) {
    throw new AppError('invalid_upload', 'Invalid file path.', 400)
  }
  return key
}

export async function saveBytes(bytes: Buffer, contentType: string, prefix: string): Promise<{ key: string }> {
  const detected = detectUpload(bytes, contentType)
  if (!detected) throw new AppError('invalid_upload', 'Upload a JPEG, PNG, GIF, WebP, PDF, MP4, or WebM file.', 415)
  assertUploadSize(detected.kind, bytes.length)
  const ext = detected.contentType.split('/')[1]?.replace('jpeg', 'jpg') ?? 'bin'
  const key = safeKey(`${prefix}/${id()}.${ext}`)
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const { put } = await import('@vercel/blob')
    const access = detected.kind === 'document' ? 'private' : 'public'
    const stored = await put(key, bytes, { access, token: process.env.BLOB_READ_WRITE_TOKEN, contentType: detected.contentType })
    return { key: access === 'public' ? stored.url : key }
  }
  if (process.env.S3_BUCKET && process.env.S3_REGION) {
    const { S3Client, PutObjectCommand } = await import('@aws-sdk/client-s3')
    const client = new S3Client({ region: process.env.S3_REGION })
    await client.send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key, Body: bytes, ContentType: detected.contentType }))
    return { key }
  }
  const root = process.env.UPLOAD_DIR ?? path.join(process.cwd(), 'data', 'uploads')
  const target = path.join(root, key)
  if (!target.startsWith(path.resolve(root))) throw new AppError('invalid_upload', 'Invalid file path.', 400)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, bytes)
  return { key }
}

export async function readLocalBytes(key: string): Promise<Buffer | null> {
  const safe = safeKey(key)
  const root = path.resolve(process.env.UPLOAD_DIR ?? path.join(process.cwd(), 'data', 'uploads'))
  const target = path.resolve(root, safe)
  if (!target.startsWith(root)) return null
  try {
    return await readFile(target)
  } catch {
    return null
  }
}

export function presentPublicMedia(key: string | null | undefined): string | null {
  return resolveMediaUrl(key, blobPublicBaseFromEnv())
}

export type StoredBody =
  | { kind: 'bytes'; bytes: Uint8Array; contentType: string }
  | { kind: 'stream'; stream: ReadableStream<Uint8Array>; contentType: string }
  | { kind: 'redirect'; url: string }

/** Local disk first, so development keeps working. Blob is used when the file is not on disk. */
export async function openStoredObject(key: string): Promise<StoredBody | null> {
  const safe = safeKey(key)
  const local = await readLocalBytes(safe)
  if (local) return { kind: 'bytes', bytes: new Uint8Array(local), contentType: contentTypeForKey(safe) }
  if (safe.startsWith('private/')) {
    if (!process.env.BLOB_READ_WRITE_TOKEN) return null
    const { get } = await import('@vercel/blob')
    const result = await get(safe, { access: 'private', token: process.env.BLOB_READ_WRITE_TOKEN })
    if (!result || result.statusCode !== 200) return null
    return { kind: 'stream', stream: result.stream, contentType: result.blob.contentType || contentTypeForKey(safe) }
  }
  const redirect = resolveMediaUrl(safe, blobPublicBaseFromEnv())
  if (redirect?.startsWith('https://')) return { kind: 'redirect', url: redirect }
  return null
}

export function contentTypeForKey(key: string): string {
  if (key.endsWith('.png')) return 'image/png'
  if (key.endsWith('.jpg') || key.endsWith('.jpeg')) return 'image/jpeg'
  if (key.endsWith('.webp')) return 'image/webp'
  if (key.endsWith('.gif')) return 'image/gif'
  if (key.endsWith('.pdf')) return 'application/pdf'
  if (key.endsWith('.mp4')) return 'video/mp4'
  if (key.endsWith('.webm')) return 'video/webm'
  return 'application/octet-stream'
}

export function uploadKind(contentType: string): 'image' | 'video' | 'document' {
  if (contentType.startsWith('image/')) return 'image'
  if (contentType.startsWith('video/')) return 'video'
  return 'document'
}
