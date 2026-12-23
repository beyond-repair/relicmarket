import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/robots.txt')({
  server: {
    handlers: {
      GET: async () => {
        const { siteOrigin } = await import('../server/site-url')
        const body = [
          'User-agent: *',
          'Allow: /',
          'Disallow: /account',
          'Disallow: /admin',
          'Disallow: /cart',
          'Disallow: /collection',
          'Disallow: /favorites',
          'Disallow: /messages',
          'Disallow: /orders',
          'Disallow: /sell',
          'Disallow: /api/',
          '',
          'Sitemap: ' + siteOrigin() + '/sitemap.xml',
          '',
        ].join('\n')
        return new Response(body, {
          headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' },
        })
      },
    },
  },
})
