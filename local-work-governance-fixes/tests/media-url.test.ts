import { describe, expect, it } from 'vitest'
import { resolveMediaUrl } from '../src/media-url'

const base = 'https://w60sesiqj67wpbct.public.blob.vercel-storage.com'

describe('media URLs', () => {
  it('keeps local public files on the disk route when no Blob base is configured', () => {
    expect(resolveMediaUrl('public/staging/user/photo.jpg')).toBe('/api/media/public/staging/user/photo.jpg')
  })

  it('serves public listing photos from the Blob public URL', () => {
    expect(resolveMediaUrl('public/staging/user/photo.jpg', base)).toBe(`${base}/public/staging/user/photo.jpg`)
    expect(resolveMediaUrl('public/staging/user/photo.jpg', `${base}/`)).toBe(`${base}/public/staging/user/photo.jpg`)
  })

  it('leaves an already stored Blob URL unchanged', () => {
    const stored = `${base}/public/staging/user/photo.jpg`
    expect(resolveMediaUrl(stored, base)).toBe(stored)
  })

  it('keeps private documents on the authorized route even when Blob is configured', () => {
    expect(resolveMediaUrl('private/docs/user/cert.pdf', base)).toBe('/api/media/private/docs/user/cert.pdf')
  })

  it('rejects path traversal and empty keys', () => {
    expect(resolveMediaUrl(null)).toBeNull()
    expect(resolveMediaUrl('')).toBeNull()
    expect(resolveMediaUrl('public/../secret.jpg', base)).toBeNull()
  })
})
