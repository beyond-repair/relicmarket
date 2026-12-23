import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/api/webhooks/stripe')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { verifyStripeWebhook } = await import('../../../server/payments')
        const { handleStripeEvent } = await import('../../../server/stripe-commerce')
        const { getDb } = await import('../../../server/db/client')
        const raw = await request.text()
        let event
        try {
          event = verifyStripeWebhook(raw, request.headers.get('stripe-signature'))
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Invalid webhook'
          const status = error instanceof Error && 'status' in error && typeof error.status === 'number' ? error.status : 400
          return Response.json({ error: message }, { status })
        }
        try {
          const outcome = await handleStripeEvent(getDb(), event)
          return Response.json(outcome)
        } catch (error) {
          // Return 500 so Stripe retries later; every handler is idempotent by event id.
          console.error('stripe webhook failed', event.id, event.type, error)
          return Response.json({ error: 'Webhook processing failed' }, { status: 500 })
        }
      },
    },
  },
})
