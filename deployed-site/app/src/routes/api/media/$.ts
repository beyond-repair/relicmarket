import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/api/media/$')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const key = params._splat
        if (!key || key.includes('..') || key.startsWith('http')) return new Response('Not found', { status: 404 })
        if (key.startsWith('private/')) {
          const { getCookie } = await import('@tanstack/react-start/server')
          const { userFromSessionToken } = await import('../../../server/auth')
          const { getDb } = await import('../../../server/db/client')
          const actor = await userFromSessionToken(getDb(), getCookie('rm_session'))
          const staff = actor?.roles.includes('admin') || actor?.roles.includes('owner')
          if (!actor || (!staff && !key.includes(actor.id))) return new Response('Forbidden', { status: 403 })
        }
        const { contentTypeForKey, openStoredObject } = await import('../../../server/storage')
        const opened = await openStoredObject(decodeURIComponent(key))
        if (!opened) return new Response('Not found', { status: 404 })
        if (opened.kind === 'redirect') return Response.redirect(opened.url, 302)
        const headers = {
          'content-type': opened.contentType || contentTypeForKey(key),
          'x-content-type-options': 'nosniff',
          'cache-control': key.startsWith('public/') ? 'public, max-age=3600' : 'private, no-store',
        }
        if (opened.kind === 'bytes') {
          const copy = new ArrayBuffer(opened.bytes.byteLength)
          new Uint8Array(copy).set(opened.bytes)
          return new Response(copy, { headers })
        }
        return new Response(opened.stream, { headers })
      },
    },
  },
})
