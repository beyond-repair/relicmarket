import { Link, createFileRoute } from '@tanstack/react-router'
import { CONTACT_EMAIL } from '../market-status'

export const Route = createFileRoute('/terms')({
  head: () => ({ meta: [{ title: 'Terms of use · RelicMarket' }] }),
  component: TermsPage,
})

function TermsPage() {
  return (
    <div className="wrap">
      <h1 className="font-serif text-4xl">Terms of use</h1>
      <p className="muted">Last updated December 23, 2026.</p>
      <article className="panel">
        <p>
          These terms cover the use of RelicMarket (https://relicmarket.vercel.app), a collectibles marketplace
          operated by William Ware, Atomic Dream Labs. By using the site or signing in to an account, you agree to
          these terms. Questions: <a href={'mailto:' + CONTACT_EMAIL}>{CONTACT_EMAIL}</a>.
        </p>
      </article>
      <article className="panel">
        <h2>Buying and selling are not open yet</h2>
        <p>
          Checkout is not switched on, so nothing on RelicMarket can be bought or paid for right now. While that is the
          case, new public sign-ups are closed. Existing accounts can still sign in. If payments open in Stripe test
          mode first, checkout will accept Stripe test cards only and no real money will be charged.
        </p>
      </article>
      <article className="panel">
        <h2>Accounts</h2>
        <ul>
          <li>Give accurate account details and keep your password to yourself. You are responsible for activity on your account.</li>
          <li>Accounts may be suspended or banned for breaking these terms or the house rules.</li>
        </ul>
      </article>
      <article className="panel">
        <h2>Listings and house rules</h2>
        <ul>
          <li>
            Sellers are responsible for their listings, including descriptions, condition, and authenticity claims.
            RelicMarket labels how authenticity is described and does not guarantee that an item is authentic or worth a
            particular amount.
          </li>
          <li>
            Counterfeit, stolen, fraudulent, and prohibited items are not allowed. The{' '}
            <Link to="/policies">house rules</Link> describe these in more detail and are part of these terms.
          </li>
          <li>RelicMarket may remove listings that break these terms or the house rules.</li>
        </ul>
      </article>
      <article className="panel">
        <h2>Fees, payments, and payouts</h2>
        <p>
          When buying and selling open, RelicMarket plans to charge a commission on sales. The commission rate is set by
          the owner and shown before it applies. Payment processing fees are separate from the commission. Payments and
          seller payouts are planned through Stripe. No payments are taken today.
        </p>
      </article>
      <article className="panel">
        <h2>Messages and conduct</h2>
        <p>
          Use messages, offers, and bids honestly. Do not harass other users, try to get around the site’s rules, or
          interfere with how the site works.
        </p>
      </article>
      <article className="panel">
        <h2>Changes</h2>
        <p>These terms may be updated as the site changes, for example when payments open. The date above shows the latest update.</p>
      </article>
      <article className="panel">
        <h2>Contact</h2>
        <p>
          Contact RelicMarket at <a href={'mailto:' + CONTACT_EMAIL}>{CONTACT_EMAIL}</a>. See also the{' '}
          <Link to="/privacy">privacy policy</Link>.
        </p>
      </article>
    </div>
  )
}
