import { Link, createFileRoute } from '@tanstack/react-router'
import { Rail } from '../components/site'
import { getHome, getMarketStatus } from '../server/fn'

export const Route = createFileRoute('/')({
  loader: async () => {
    const [data, market] = await Promise.all([getHome(), getMarketStatus()])
    return { ...data, market }
  },
  component: HomePage,
})

function HomePage() {
  const data = Route.useLoaderData()
  const { rails, categories } = data
  return (
    <div className="wrap">
      <section className="hero">
        <div>
          <h1>The case for things worth keeping.</h1>
          <p className="lede">
            Memorabilia, cards, antiques, and the objects people refuse to throw away.{' '}
            {data.market === 'closed'
              ? 'Buying and selling are not open yet. When they open, sellers will list and buyers will be able to bid, offer, or buy.'
              : data.market === 'test'
                ? 'Sellers list. Buyers bid, offer, or buy, using Stripe test mode only: no real money is charged.'
                : 'Sellers list. Buyers bid, offer, or buy.'}{' '}
            The house takes a commission the owner can change.
          </p>
          <form className="hero-search" action="/search" method="get">
            <input name="q" aria-label="Search the market" placeholder="Mantle, Matchbox, license plate, Atari…" />
            <button className="btn" type="submit">
              Search the cases
            </button>
          </form>
        </div>
        <div className="panel">
          <p className="muted">A photograph, a price, and a seller’s word. Authenticity is labeled, never assumed.</p>
          <Link className="btn-dark" to="/sell/new">
            {data.market === 'closed' ? 'Selling is not open yet' : 'List a piece'}
          </Link>
        </div>
      </section>
      <section className="section">
        <h2>Browse the floor</h2>
        <div className="category-grid">
          {categories.map((category: { slug: string; name: string; children: Array<{ slug: string; name: string }> }) => (
            <Link key={category.slug} to="/c/$slug" params={{ slug: category.slug }} className="category-tile">
              <span className="muted">{category.children.length} shelves</span>
              <strong>{category.name}</strong>
            </Link>
          ))}
        </div>
      </section>
      <Rail title="Featured" note="Placed by staff. Paid promotions are not switched on." items={rails.featuredListings.map((item: { id: string; title: string }) => ({ ...item, asking_price_cents: null }))} />
      <Rail title="Just listed" items={rails.recent} />
      <Rail title="Most watched" note="Ordered by favorites and views, not a separate popularity model." items={rails.popular} />
      <Rail title="Ending soon" note="Close times come from the server." items={rails.ending} />
      <Rail title="Scarce quantity" note={rails.scarceNote} items={rails.scarce} />
      <Rail title="Recently sold" items={rails.sold} />
      <section className="section">
        <h2>Featured sellers</h2>
        {rails.featuredSellers.length === 0 ? <p className="muted">No seller is featured until staff says so. A verified badge is the same: it is granted, not automatic.</p> : (
          <div className="card-grid">
            {rails.featuredSellers.map((seller: { shop_slug: string; shop_name: string; verified_badge: boolean }) => (
              <div key={seller.shop_slug} className="panel">
                <strong>{seller.shop_name}</strong>
                {seller.verified_badge ? <div className="chip">Verified seller</div> : null}
              </div>
            ))}
          </div>
        )}
      </section>
      {rails.banners.length > 0 ? (
        <section className="section">
          {rails.banners.map((banner: { id: string; title: string; body: string }) => (
            <article key={banner.id} className="panel">
              <h2>{banner.title}</h2>
              <p>{banner.body}</p>
            </article>
          ))}
        </section>
      ) : null}
    </div>
  )
}
