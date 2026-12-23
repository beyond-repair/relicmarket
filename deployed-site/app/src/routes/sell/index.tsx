import { Link, createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { money } from '../../components/site'
import { getDashboard, offerResponseAction, pauseAction, payoutAction } from '../../server/fn'

export const Route = createFileRoute('/sell/')({
  loader: () => getDashboard(),
  component: SellHome,
})

function SellHome() {
  const data = Route.useLoaderData()
  const [error, setError] = useState('')
  if (!data) return <div className="wrap"><a href="/login">Sign in</a></div>
  if (!data.actor.roles.includes('seller')) {
    return <div className="wrap"><p>This account is not a seller yet.</p><Link to="/register">Register a shop</Link></div>
  }
  return (
    <div className="wrap">
      <h1 className="font-serif text-4xl">{data.actor.shopName ?? 'Your shop'}</h1>
      <Link className="btn" to="/sell/new">New listing</Link>
      {error ? <p className="error">{error}</p> : null}
      <section className="section">
        <h2>Listings</h2>
        <table className="table">
          <tbody>
            {data.listings.map((listing: { id: string; title: string; status: string; asking_price_cents: number | null; is_demo: boolean }) => (
              <tr key={listing.id}>
                <td><a href={`/listing/${listing.id}`}>{listing.title}</a>{listing.is_demo ? ' · Demo' : ''}</td>
                <td>{listing.status}</td>
                <td>{money(listing.asking_price_cents)}</td>
                <td>
                  <button className="btn-ghost" type="button" onClick={async () => {
                    const result = await pauseAction({ data: { listingId: listing.id, status: listing.status === 'paused' ? 'active' : 'paused' } })
                    if (!result.ok) setError(result.error)
                    else window.location.reload()
                  }}>
                    {listing.status === 'paused' ? 'Resume' : 'Pause'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="section">
        <h2>Offers</h2>
        {data.offers.map((offer: { id: string; amount_cents: number; status: string; message: string }) => (
          <article key={offer.id} className="panel">
            <p>{money(offer.amount_cents)} · {offer.status}</p>
            <p>{offer.message}</p>
            {offer.status === 'pending' ? (
              <div>
                <button className="btn" type="button" onClick={async () => {
                  const result = await offerResponseAction({ data: { offerId: offer.id, decision: 'accept' } })
                  if (!result.ok) setError(result.error)
                  else window.location.reload()
                }}>Accept</button>
                <button className="btn-ghost" type="button" onClick={async () => {
                  const result = await offerResponseAction({ data: { offerId: offer.id, decision: 'decline' } })
                  if (!result.ok) setError(result.error)
                  else window.location.reload()
                }}>Decline</button>
              </div>
            ) : null}
          </article>
        ))}
      </section>
      <section className="section">
        <h2>Payouts</h2>
        <p className="muted">A payout request does not mean the money has been sent. Stripe Connect has to be approved before a transfer exists.</p>
        <button className="btn-dark" type="button" onClick={async () => {
          const result = await payoutAction()
          if (!result.ok) setError(result.error)
          else setError(`Requested ${money(result.amountCents)}. Transfer: ${result.transfer}.`)
        }}>Request eligible payouts</button>
        <ul>
          {data.payouts.map((payout: { id: string; amount_cents: number; status: string; hold_reason: string }) => (
            <li key={payout.id}>{money(payout.amount_cents)} · {payout.status} {payout.hold_reason}</li>
          ))}
        </ul>
      </section>
    </div>
  )
}
