import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { authenticityCopy, mediaUrl, money } from '../components/site'
import { bidAction, cartAction, favoriteAction, followAction, getListingPage, messageAction, offerAction, reportAction, getMarketStatus } from '../server/fn'

export const Route = createFileRoute('/listing/$id')({
  loader: async ({ params }) => {
    const [page, market] = await Promise.all([getListingPage({ data: { id: params.id } }), getMarketStatus()])
    return { page, market }
  },
  component: ListingPage,
})

function ListingPage() {
  const { page: data, market } = Route.useLoaderData()
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  if (!data) return <div className="wrap">That listing is not available.</div>
  const listing = data.listing
  const photos = data.images as Array<{ storage_key: string; alt_text: string }>
  return (
    <div className="wrap listing-layout">
      <div className="gallery">
        <div className="hero-photo">
          {photos[0] ? <img src={mediaUrl(photos[0].storage_key) ?? ''} alt={photos[0].alt_text} /> : <span>No photograph</span>}
        </div>
        <div className="card-grid">
          {photos.slice(1).map((photo) => (
            <img key={photo.storage_key} src={mediaUrl(photo.storage_key) ?? ''} alt="" />
          ))}
        </div>
      </div>
      <div className="panel">
        {listing.is_demo ? <span className="chip demo">Demo</span> : null}
        <span className="chip">{listing.condition}</span>
        <h1 className="font-serif text-4xl">{listing.title}</h1>
        <p className="price">{listing.listing_type === 'auction' ? money(data.auction?.currentPriceCents) : money(listing.asking_price_cents)}</p>
        <p>{listing.shop_name}{listing.verified_badge ? ' · Verified seller' : ''}</p>
        <p className="note">{authenticityCopy(listing.authenticity_status)}</p>
        {listing.certification_number ? <p>Certification {listing.certification_number}</p> : null}
        <p>{listing.description}</p>
        <p className="muted">
          {listing.brand ? `${listing.brand} · ` : ''}
          {listing.production_year ?? listing.era} · {listing.location_text} · Shipping {money(listing.shipping_domestic_cents)}
        </p>
        {data.auction ? <Clock endsAt={data.auction.endsAt} /> : null}
        {data.auction?.hasReserve ? <p>{data.auction.reserveMet ? 'Reserve met' : 'Reserve not met'}</p> : null}
        {error ? <p className="error">{error}</p> : null}
        {note ? <p>{note}</p> : null}
        {market === 'closed' ? (
          <p className="note">Buying and selling are not open yet. Checkout is not switched on, so nothing on RelicMarket can be bought or paid for right now.</p>
        ) : market === 'test' ? (
          <p className="note">Stripe test mode: checkout accepts Stripe test cards only, and no real money is charged.</p>
        ) : null}
        {data.auction && data.auction.status === 'live' ? (
          <form
            className="form"
            onSubmit={async (event) => {
              event.preventDefault()
              const form = new FormData(event.currentTarget)
              const result = await bidAction({ data: { auctionId: data.auction.id, max: String(form.get('max')) } })
              if (!result.ok) setError(result.error)
              else {
                setNote(result.youAreLeading ? 'You are leading. The price is the server price.' : 'Bid recorded. You are not leading.')
                window.location.reload()
              }
            }}
          >
            <label>
              Maximum bid
              <input name="max" inputMode="decimal" required placeholder="Your maximum, not the public price" />
            </label>
            <button className="btn" type="submit">
              Place bid
            </button>
          </form>
        ) : null}
        {listing.listing_type === 'fixed' && listing.status === 'active' ? (
          <div className="form">
            <button
              className="btn"
              type="button"
              onClick={async () => {
                const result = await cartAction({ data: { listingId: listing.id, quantity: 1 } })
                if (!result.ok) setError(result.error)
                else window.location.href = '/cart'
              }}
            >
              Add to cart
            </button>
            {listing.min_offer_cents ? (
              <form
                className="form"
                onSubmit={async (event) => {
                  event.preventDefault()
                  const form = new FormData(event.currentTarget)
                  const result = await offerAction({
                    data: { listingId: listing.id, amount: String(form.get('amount')), message: String(form.get('message') ?? '') },
                  })
                  if (!result.ok) setError(result.error)
                  else setNote('Offer sent. The seller accepts or declines on the server.')
                }}
              >
                <label>
                  Offer
                  <input name="amount" required inputMode="decimal" />
                </label>
                <label>
                  Note
                  <input name="message" />
                </label>
                <button className="btn-dark" type="submit">
                  Make offer
                </button>
              </form>
            ) : null}
          </div>
        ) : null}
        <form
          className="form"
          onSubmit={async (event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const result = await messageAction({ data: { listingId: listing.id, body: String(form.get('body')) } })
            if (!result.ok) setError(result.error)
            else window.location.href = `/messages/${result.threadId}`
          }}
        >
          <label>
            Message the seller
            <textarea name="body" required />
          </label>
          <button className="btn-ghost" type="submit">
            Send
          </button>
        </form>
        <button className="btn-ghost" type="button" onClick={async () => {
          const result = await favoriteAction({ data: { listingId: listing.id } })
          if (!result.ok) setError(result.error)
          else setNote(result.favorited ? 'Saved.' : 'Removed from favorites.')
        }}>
          Save
        </button>
        <button className="btn-ghost" type="button" onClick={async () => {
          const result = await followAction({ data: { sellerId: listing.seller_id } })
          if (!result.ok) setError(result.error)
          else setNote('Following this seller.')
        }}>
          Follow seller
        </button>
        <form
          className="form"
          onSubmit={async (event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const result = await reportAction({
              data: {
                targetType: 'listing',
                targetId: listing.id,
                reason: String(form.get('reason')),
                details: String(form.get('details') ?? ''),
              },
            })
            if (!result.ok) setError(result.error)
            else setNote('Report sent to staff.')
          }}
        >
          <label>
            Report
            <select name="reason" defaultValue="counterfeit">
              <option value="counterfeit">Counterfeit</option>
              <option value="stolen">Stolen</option>
              <option value="prohibited">Prohibited</option>
              <option value="fraud">Fraud</option>
              <option value="other">Other</option>
            </select>
          </label>
          <input name="details" placeholder="What should staff know?" />
          <button className="btn-ghost" type="submit">
            Report item
          </button>
        </form>
        <h2>Bid history</h2>
        <ul>
          {data.bids.map((bid: { id: string; displayName: string; publicAmountCents: number; maxCents: number | null }) => (
            <li key={bid.id}>
              {bid.displayName} · public {money(bid.publicAmountCents)}
              {bid.maxCents != null ? ` · your maximum ${money(bid.maxCents)}` : ''}
            </li>
          ))}
        </ul>
        {data.sellerRating.count > 0 ? <p>Seller rating {Number(data.sellerRating.average).toFixed(1)} from {data.sellerRating.count} reviews</p> : <p className="muted">No seller reviews yet.</p>}
      </div>
    </div>
  )
}

function Clock({ endsAt }: { endsAt: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const remain = new Date(endsAt).getTime() - now
  const text = remain <= 0 ? 'The server is closing this auction' : formatRemain(remain)
  return <p className="clock">Display clock: {text}. Bidding stops when the server says so, not when this clock hits zero.</p>
}

function formatRemain(ms: number) {
  const total = Math.floor(ms / 1000)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return `${hours}h ${minutes}m ${seconds}s`
}
