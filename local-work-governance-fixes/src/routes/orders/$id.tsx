import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { money } from '../../components/site'
import { addressAction, disputeAction, getOrderPage, payOrderAction, refundOrderAction, shipAction } from '../../server/fn'

export const Route = createFileRoute('/orders/$id')({
  loader: ({ params }) => getOrderPage({ data: { id: params.id } }),
  component: OrderPage,
})

function OrderPage() {
  const data = Route.useLoaderData()
  const [error, setError] = useState('')
  if (!data) return <div className="wrap">Order not available.</div>
  const order = data.order
  const isBuyer = data.viewerId === order.buyer_id
  const isSeller = data.viewerId === order.seller_id
  return (
    <div className="wrap">
      <h1 className="font-serif text-4xl">Order</h1>
      {isBuyer && order.status === 'pending_payment' && data.checkoutReturn === 'success' ? (
        <p className="note">Thanks. Stripe is confirming your payment on the server. This page shows "paid" once that confirmation arrives; refresh in a moment.</p>
      ) : null}
      {isBuyer && order.status === 'pending_payment' && data.checkoutReturn === 'canceled' ? (
        <p className="note">Checkout was canceled. You have not been charged.</p>
      ) : null}
      <p>Status: {order.status}</p>
      <p>Items {money(order.subtotal_cents)} · Shipping {money(order.shipping_cents)} · Buyer fee {money(order.buyer_fee_cents)}</p>
      <p className="price">Total {money(order.total_cents)}</p>
      <p>Platform commission {money(order.commission_cents)}. Processor fee {order.processor_fee_cents == null ? 'not reported' : money(order.processor_fee_cents)}. Seller net {money(order.seller_net_cents)}.</p>
      <ul>
        {data.items.map((item: { id: string; title_snapshot: string; quantity: number; unit_price_cents: number }) => (
          <li key={item.id}>{item.title_snapshot} × {item.quantity} · {money(item.unit_price_cents)}</li>
        ))}
      </ul>
      {data.shipment ? <p>Shipment {data.shipment.status} {data.shipment.carrier} {data.shipment.tracking_number}</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {isBuyer && order.status === 'pending_payment' ? (
        <div className="panel form">
          <p className="note">Payment is confirmed on the server. A button press is not a receipt. This environment uses local settlement when Stripe test keys are absent, and it refuses live charges.</p>
          <form
            className="form"
            onSubmit={async (event) => {
              event.preventDefault()
              const form = new FormData(event.currentTarget)
              const saved = await addressAction({
                data: {
                  line1: String(form.get('line1')),
                  city: String(form.get('city')),
                  region: String(form.get('region')),
                  postalCode: String(form.get('postalCode')),
                  country: String(form.get('country') || 'US'),
                },
              })
              if (!saved.ok) {
                setError(saved.error)
                return
              }
              const paid = await payOrderAction({ data: { orderId: order.id, addressId: saved.addressId } })
              if (!paid.ok) setError(paid.error)
              else if ('redirectUrl' in paid && paid.redirectUrl) window.location.href = paid.redirectUrl
              else window.location.reload()
            }}
          >
            <label>Address<input name="line1" required /></label>
            <label>City<input name="city" required /></label>
            <label>Region<input name="region" required /></label>
            <label>Postal code<input name="postalCode" required /></label>
            <label>Country<input name="country" defaultValue="US" maxLength={2} /></label>
            <button className="btn" type="submit">{data.paymentsMode === 'stripe_test' ? 'Pay with card (Stripe test mode)' : 'Pay with server settlement'}</button>
          </form>
          {data.addresses.length > 0 ? (
            <button
              className="btn-ghost"
              type="button"
              onClick={async () => {
                const paid = await payOrderAction({ data: { orderId: order.id, addressId: data.addresses[0].id } })
                if (!paid.ok) setError(paid.error)
                else if ('redirectUrl' in paid && paid.redirectUrl) window.location.href = paid.redirectUrl
                else window.location.reload()
              }}
            >
              Pay with saved address
            </button>
          ) : null}
        </div>
      ) : null}
      {isSeller && ['paid', 'fulfilling', 'shipped'].includes(order.status) ? (
        <form
          className="form panel"
          onSubmit={async (event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const result = await shipAction({
              data: { orderId: order.id, carrier: String(form.get('carrier')), trackingNumber: String(form.get('tracking')) },
            })
            if (!result.ok) setError(result.error)
            else window.location.reload()
          }}
        >
          <label>Carrier<input name="carrier" required /></label>
          <label>Tracking<input name="tracking" required /></label>
          <button className="btn" type="submit">Mark shipped</button>
        </form>
      ) : null}
      {data.viewerStaff && order.paid_at && order.status !== 'refunded' ? (
        <form
          className="form panel"
          onSubmit={async (event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const result = await refundOrderAction({ data: { orderId: order.id, reason: String(form.get('refundReason')) } })
            if (!result.ok) setError(result.error)
            else window.location.reload()
          }}
        >
          <label>Refund reason (staff)<input name="refundReason" required minLength={3} /></label>
          <button className="btn-ghost" type="submit">Refund this order in full</button>
        </form>
      ) : null}
      {order.paid_at ? (
        <form
          className="form"
          onSubmit={async (event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const result = await disputeAction({
              data: { orderId: order.id, reason: String(form.get('reason')), details: String(form.get('details') ?? '') },
            })
            if (!result.ok) setError(result.error)
            else window.location.reload()
          }}
        >
          <label>Open a dispute<input name="reason" required /></label>
          <textarea name="details" />
          <button className="btn-ghost" type="submit">Open dispute</button>
        </form>
      ) : null}
    </div>
  )
}
