import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/api/webhooks/stripe')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { verifyStripeWebhook, applyProviderEvent } = await import('../../../server/payments')
        const { getDb } = await import('../../../server/db/client')
        const raw = await request.text()
        try {
          const event = verifyStripeWebhook(raw, request.headers.get('stripe-signature'))
          const object = event.data.object as { metadata?: { orderId?: string }; amount?: number; id?: string }
          const orderId = object.metadata?.orderId
          if (event.type === 'payment_intent.succeeded' && orderId) {
            await applyProviderEvent(getDb(), {
              provider: 'stripe',
              eventId: event.id,
              type: 'payment.succeeded',
              orderId,
              amountCents: object.amount ?? 0,
              processorFeeCents: null,
            })
          } else if (event.type === 'charge.dispute.created' && orderId) {
            await applyProviderEvent(getDb(), {
              provider: 'stripe',
              eventId: event.id,
              type: 'charge.dispute.created',
              orderId,
              amountCents: object.amount ?? 0,
            })
          }
          return Response.json({ received: true })
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Invalid webhook'
          const status = message.toLowerCase().includes('signature') ? 400 : 403
          return Response.json({ error: message }, { status })
        }
      },
    },
  },
})
