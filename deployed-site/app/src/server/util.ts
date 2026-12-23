import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'

function scryptAsync(
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, options, (error, derived) => {
      if (error) reject(error)
      else resolve(derived)
    })
  })
}

export function id(): string {
  return crypto.randomUUID()
}

export function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return base || 'item'
}

export async function hashPassword(password: string): Promise<string> {
  const N = process.env.NODE_ENV === 'test' ? 4096 : 16384
  const salt = randomBytes(16)
  const derived = (await scryptAsync(password, salt, 32, { N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }))
  return `scrypt$${N}$8$1$${salt.toString('base64url')}$${derived.toString('base64url')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const N = Number(parts[1])
  const r = Number(parts[2])
  const p = Number(parts[3])
  const salt = Buffer.from(parts[4] ?? '', 'base64url')
  const expected = Buffer.from(parts[5] ?? '', 'base64url')
  if (!N || !r || !p || salt.length === 0 || expected.length === 0) return false
  const derived = (await scryptAsync(password, salt, expected.length, { N, r, p, maxmem: 64 * 1024 * 1024 }))
  if (derived.length !== expected.length) return false
  return timingSafeEqual(derived, expected)
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function randomToken(): string {
  return randomBytes(32).toString('base64url')
}

export function ilikePattern(raw: string): string {
  const escaped = raw.replace(/[\\%_]/g, (char) => `\\${char}`)
  return `%${escaped}%`
}
