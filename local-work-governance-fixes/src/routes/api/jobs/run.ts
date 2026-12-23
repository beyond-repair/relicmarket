import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/api/jobs/run')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { timingSafeEqual } = await import('node:crypto')
        const expected = process.env.CRON_SECRET ?? ''
        const header = request.headers.get('authorization') ?? ''
        const provided = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : ''
        if (!expected || provided.length !== expected.length || !timingSafeEqual(Buffer.from(provided), Buffer.from(expected))) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { getDb } = await import('../../../server/db/client')
        const { runJobs } = await import('../../../server/jobs')
        const result = await runJobs(getDb())
        return Response.json({ ok: true, ...result })
      },
    },
  },
})
