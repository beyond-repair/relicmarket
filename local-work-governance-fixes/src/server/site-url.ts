export const DEFAULT_SITE_ORIGIN = 'https://relicmarket.vercel.app'

/** Public origin for robots.txt and sitemap.xml. Uses APP_URL when it is a valid http(s) URL. */
export function siteOrigin(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.APP_URL?.trim()
  if (raw) {
    try {
      const url = new URL(raw)
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.origin
    } catch {
      // fall through to the default
    }
  }
  return DEFAULT_SITE_ORIGIN
}
