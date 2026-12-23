import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/api/health')({
  server: {
    handlers: {
      GET: async () => {
        const { paymentsMode } = await import('../../server/payments')
        const { getDb } = await import('../../server/db/client')
        let database = 'down'
        try {
          await getDb().selectFrom('marketplace_settings').select('id').where('id', '=', 1).executeTakeFirst()
          database = 'up'
        } catch {
          database = 'down'
        }
        return Response.json({
          ok: database === 'up',
          service: 'relicmarket',
          database,
          payments: paymentsMode(),
          liveCharges: false,
        })
      },
    },
  },
})
