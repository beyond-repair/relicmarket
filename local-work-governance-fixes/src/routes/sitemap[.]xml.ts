import { createFileRoute } from '@tanstack/react-router'

const PUBLIC_PATHS = ['/', '/search', '/policies', '/privacy', '/terms', '/login', '/register']

function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c] ?? c)
}

export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: async () => {
        const { siteOrigin } = await import('../server/site-url')
        const origin = siteOrigin()
        const paths = [...PUBLIC_PATHS]
        try {
          const { getDb } = await import('../server/db/client')
          const { categoryTree } = await import('../server/catalog')
          const tree = await categoryTree(getDb())
          for (const parent of tree) {
            paths.push('/c/' + encodeURIComponent(parent.slug))
            for (const child of parent.children) paths.push('/c/' + encodeURIComponent(child.slug))
          }
        } catch {
          // Database unavailable: still list the fixed public pages.
        }
        try {
          const { getDb } = await import('../server/db/client')
          const rows = await getDb()
            .selectFrom('listings')
            .select('id')
            .where('status', '=', 'active')
            .orderBy('created_at', 'desc')
            .limit(1000)
            .execute()
          for (const row of rows) paths.push('/listing/' + row.id)
        } catch {
          // Skip listings if they cannot be read.
        }
        const body =
          '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
          paths.map((p) => '  <url><loc>' + escapeXml(origin + p) + '</loc></url>').join('\n') +
          '\n</urlset>\n'
        return new Response(body, {
          headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' },
        })
      },
    },
  },
})
