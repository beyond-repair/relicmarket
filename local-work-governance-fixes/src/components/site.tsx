import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { resolveMediaUrl } from '../media-url'
import { formatMoney } from '../server/money'
import { CONTACT_EMAIL, NOT_OPEN_NOTICE, TEST_MODE_NOTICE } from '../market-status'
import type { MarketStatus } from '../market-status'

export type Viewer = {
  id: string
  displayName: string
  roles: string[]
  shopName: string | null
} | null

export function money(cents: number | null | undefined) {
  if (cents == null) return '—'
  return formatMoney(cents)
}

export function mediaUrl(key: string | null | undefined) {
  const configured = import.meta.env.VITE_BLOB_PUBLIC_BASE_URL
  const base = typeof configured === 'string' && configured.trim().length > 0 ? configured : undefined
  return resolveMediaUrl(key, base)
}

export function authenticityCopy(status: string) {
  if (status === 'platform_verified') {
    return 'Platform-verified: a RelicMarket reviewer inspected the documentation. This is not a promise of value or an appraisal.'
  }
  if (status === 'third_party_authenticated') {
    return 'Third-party authenticated: the seller supplied a certification number. RelicMarket has not inspected this item.'
  }
  return 'Seller-described: condition and authenticity are the seller’s account. RelicMarket has not verified this item.'
}

export function Header({ me }: { me: Viewer }) {
  const [open, setOpen] = useState(false)
  const staff = me?.roles.includes('admin') || me?.roles.includes('owner')
  return (
    <header className="site-header">
      <div className="header-row">
        <Link to="/" className="wordmark">
          RelicMarket
          <small>COLLECTORS SINCE THE FIRST BID</small>
        </Link>
        <form className="header-search" action="/search" method="get">
          <input name="q" aria-label="Search collectibles" placeholder="Search cards, plates, programs, toys…" />
          <button type="submit">Search</button>
        </form>
        <button className="nav-toggle" type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          Menu
        </button>
        <nav className={open ? 'site-nav open' : 'site-nav'}>
          <a href="/search">Browse</a>
          <Link to="/sell/new">Sell</Link>
          {me ? <Link to="/orders">Orders</Link> : null}
          {me ? <Link to="/messages">Messages</Link> : null}
          {me ? <Link to="/collection">Collection</Link> : null}
          {staff ? <Link to="/admin">Admin</Link> : null}
          {me ? <Link to="/account">{me.displayName}</Link> : <Link to="/login">Sign in</Link>}
        </nav>
      </div>
    </header>
  )
}

export function MarketNotice({ status }: { status: MarketStatus }) {
  if (status === 'local') return null
  return (
    <div className="market-notice" role="status">
      <div className="wrap">{status === 'closed' ? NOT_OPEN_NOTICE : TEST_MODE_NOTICE}</div>
    </div>
  )
}

export const NETWORK_SITES = [
  { href: 'https://adl-clearshelf.vercel.app/', name: 'ClearShelf', note: 'directory of free and freemium tools' },
  { href: 'https://adl-onerealphoto.vercel.app/', name: 'OneRealPhoto', note: 'Etsy photo-rule shop audit kit' },
  { href: 'https://adl-shipsmoke.vercel.app/', name: 'ShipSmoke', note: 'free website smoke test' },
  { href: 'https://adl-emailpicks.vercel.app/', name: 'EmailPicks', note: 'email marketing tools compared' },
  { href: 'https://adl-stackpicks.vercel.app/', name: 'StackPicks', note: 'VPN plans compared' },
] as const

export function Footer({ market }: { market?: MarketStatus }) {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <strong>RelicMarket</strong>
        <span>Operated by William Ware, Atomic Dream Labs.</span>
        {market === 'closed' ? <span>Buying and selling are not open yet.</span> : null}
        <span>Commission is configured by the owner. Processor fees are not included in that commission.</span>
        <span>
          Contact: <a href={'mailto:' + CONTACT_EMAIL}>{CONTACT_EMAIL}</a>
        </span>
        <span className="footer-links">
          <Link to="/policies">Counterfeit, stolen property, and fraud policies</Link>
          {' · '}
          <Link to="/privacy">Privacy policy</Link>
          {' · '}
          <Link to="/terms">Terms of use</Link>
        </span>
        <div className="network-footer">
          <strong>More from our network</strong> (also operated by Atomic Dream Labs):{' '}
          {NETWORK_SITES.map((site, index) => (
            <span key={site.href}>
              {index > 0 ? ' · ' : ''}
              <a href={site.href}>{site.name}</a> ({site.note})
            </span>
          ))}
        </div>
      </div>
    </footer>
  )
}

export function ProductCard({
  item,
}: {
  item: {
    id: string
    title: string
    asking_price_cents?: number | null
    condition?: string
    coverKey?: string | null
    shop_name?: string
    is_demo?: boolean
    listing_type?: string
  }
}) {
  const src = mediaUrl(item.coverKey)
  return (
    <Link to="/listing/$id" params={{ id: item.id }} className="product-card">
      <div className="photo">{src ? <img src={src} alt="" /> : <span>No photograph</span>}</div>
      <div className="meta">
        {item.is_demo ? <span className="chip demo">Demo</span> : null}
        {item.condition ? <span className="chip">{item.condition}</span> : null}
        {item.listing_type === 'auction' ? <span className="chip">Auction</span> : null}
        <strong>{item.title}</strong>
        <div className="price">{money(item.asking_price_cents)}</div>
        {item.shop_name ? <div className="muted">{item.shop_name}</div> : null}
      </div>
    </Link>
  )
}

export function Rail({ title, note, items }: { title: string; note?: string; items: Array<{ id: string; title: string; asking_price_cents?: number | null; coverKey?: string | null; is_demo?: boolean; condition?: string; shop_name?: string; listing_type?: string }> }) {
  return (
    <section className="section">
      <h2>{title}</h2>
      {note ? <p className="muted">{note}</p> : null}
      {items.length === 0 ? <p className="muted">Nothing in this case yet.</p> : <div className="card-grid">{items.map((item) => <ProductCard key={item.id} item={item} />)}</div>}
    </section>
  )
}
