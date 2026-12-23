/**
 * Public listing files are served from the Blob store when BLOB_PUBLIC_BASE_URL is set.
 * Private files always stay on the authorized /api/media route.
 * With no base URL, everything stays on that route so local disk works in development.
 */
export function resolveMediaUrl(key: string | null | undefined, blobPublicBaseUrl?: string): string | null {
  if (!key) return null
  const trimmed = key.trim()
  if (!trimmed || trimmed.includes('..') || trimmed.includes('\\') || trimmed.startsWith('/')) return null
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (trimmed.startsWith('private/')) return apiMediaPath(trimmed)
  const base = blobPublicBaseUrl?.trim().replace(/\/$/, '')
  if (base && trimmed.startsWith('public/')) return `${base}/${encodeKey(trimmed)}`
  return apiMediaPath(trimmed)
}

function apiMediaPath(key: string): string {
  return `/api/media/${encodeKey(key)}`
}

function encodeKey(key: string): string {
  return key.split('/').map((part) => encodeURIComponent(part)).join('/')
}

export function blobPublicBaseFromEnv(env: Record<string, string | undefined> = process.env): string | undefined {
  const value = env.BLOB_PUBLIC_BASE_URL || env.VITE_BLOB_PUBLIC_BASE_URL
  return value && value.trim().length > 0 ? value : undefined
}
