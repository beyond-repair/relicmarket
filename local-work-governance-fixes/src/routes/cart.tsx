import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { money } from '../components/site'
import { checkoutAction, getDashboard, getMarketStatus } from '../server/fn'

export const Route = createFileRoute('/cart')({
  loader: async () => {
    const [data, market] = await Promise.all([getDashboard(), getMarketStatus()])
    return { data, market }
  },
  component: CartPage,
})

function CartPage() {
  const { data, market } = Route.useLoaderData()
  const [error, setError] = useState('')
  if (!data) return <div className="wrap"><a href="/login">Sign in</a></div>
  return (
    <div className="wrap">
      <h1 className="font-serif text-4xl">Cart</h1>
      {market === 'closed' ? (
        <p className="note">Buying and selling are not open yet. Checkout is not switched on, so nothing in the cart can be bought right now.</p>
      ) : market === 'test' ? (
        <p className="note">Stripe test mode: checkout accepts Stripe test cards only, and no real money is charged.</p>
      ) : null}
      <p className="muted">Checkout creates orders on the server and splits them by seller. The total you pay is the order total, not a figure calculated in the browser.</p>
      {error ? <p className="error">{error}</p> : null}
      <ul>
        {data.cartItems.map((item: { id: string; title: string; asking_price_cents: number | null; quantity: number }) => (
          <li key={item.id}>{item.title} × {item.quantity} · {money(item.asking_price_cents)}</li>
        ))}
      </ul>
      {data.cartItems.length === 0 ? <p className="muted">The cart is empty.</p> : null}
      <button
        className="btn"
        type="button"
        onClick={async () => {
          const result = await checkoutAction({ data: { idempotencyKey: crypto.randomUUID() } })
          if (!result.ok) setError(result.error)
          else if (result.orderIds[0]) window.location.href = `/orders/${result.orderIds[0]}`
          else setError('Nothing was checked out.')
        }}
      >
        Checkout
      </button>
      <p className="muted">Saved favorites</p>
      <ul>
        {data.favorites.map((item: { id: string; title: string; asking_price_cents: number | null }) => (
          <li key={item.id}><a href={`/listing/${item.id}`}>{item.title}</a> {money(item.asking_price_cents)}</li>
        ))}
      </ul>
    </div>
  )
}
