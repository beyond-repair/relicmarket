import { Link, createFileRoute } from '@tanstack/react-router'
import { CONTACT_EMAIL } from '../market-status'

export const Route = createFileRoute('/privacy')({
  head: () => ({ meta: [{ title: 'Privacy policy · RelicMarket' }] }),
  component: PrivacyPage,
})

function PrivacyPage() {
  return (
    <div className="wrap">
      <h1 className="font-serif text-4xl">Privacy policy</h1>
      <p className="muted">Last updated December 23, 2026.</p>
      <article className="panel">
        <p>
          RelicMarket (https://relicmarket.vercel.app) is a collectibles marketplace operated by William Ware, Atomic
          Dream Labs. This page describes what information the site handles today. Questions:{' '}
          <a href={'mailto:' + CONTACT_EMAIL}>{CONTACT_EMAIL}</a>.
        </p>
      </article>
      <article className="panel">
        <h2>Buying, selling, and sign-ups right now</h2>
        <p>
          Buying and selling are not open yet, and while that is the case new public sign-ups are closed. Existing
          accounts can still sign in. This policy also describes what happens once payments open.
        </p>
      </article>
      <article className="panel">
        <h2>Information we store</h2>
        <ul>
          <li>
            <strong>Accounts:</strong> your email address, display name, a scrambled (hashed) form of your password,
            account status and roles, and, for sellers, a shop name and shop details.
          </li>
          <li>
            <strong>Sign-in sessions:</strong> when you sign in, the site stores a session record with an expiry time
            (up to 30 days) and, when it is available, the IP address the sign-in came from. Only a hash of the session
            token is stored.
          </li>
          <li>
            <strong>Rate limits:</strong> to slow down repeated sign-in, registration, and upload attempts, the site
            counts attempts in short time windows, using the IP address and, for sign-in, the email address.
          </li>
          <li>
            <strong>Listings and photos:</strong> listing details a seller enters (title, description, category, condition,
            price, shipping, location text) and the photos or documents uploaded for a listing.
          </li>
          <li>
            <strong>Activity on the site:</strong> messages between buyers and sellers, offers, bids, cart items,
            favorites, followed sellers, collection entries, reviews, reports, and disputes.
          </li>
          <li>
            <strong>Orders:</strong> shipping addresses and order, payment, commission, payout, and shipment records
            for orders placed through the site.
          </li>
          <li>
            <strong>Notifications:</strong> in-site notifications, and notification emails that are queued in the
            site’s outbox.
          </li>
        </ul>
      </article>
      <article className="panel">
        <h2>Cookies</h2>
        <p>
          The site sets one cookie, <code>rm_session</code>, when you sign in. It keeps you signed in, is not readable by
          page scripts, and lasts up to 30 days or until you sign out. The site does not add advertising or analytics
          cookies of its own.
        </p>
      </article>
      <article className="panel">
        <h2>Payments and Stripe</h2>
        <p>
          Payments are not switched on yet. When payments open, RelicMarket plans to use Stripe to process card
          payments and to pay sellers through Stripe Connect. Card details would then be entered on Stripe’s checkout
          and handled by Stripe, not stored by RelicMarket. Sellers who connect a Stripe account would give their
          details to Stripe under Stripe’s own terms and privacy policy.
        </p>
      </article>
      <article className="panel">
        <h2>Who else handles information</h2>
        <p>
          The site runs on hosting and database providers, and uploaded files are kept in file storage used by the
          site. Stripe would be added as a payment processor when payments open. Other users can see public listing
          information, such as listing details, photos, and shop names.
        </p>
      </article>
      <article className="panel">
        <h2>Your choices</h2>
        <p>
          To ask what information is held about your account, or to ask for it to be corrected or deleted, email{' '}
          <a href={'mailto:' + CONTACT_EMAIL}>{CONTACT_EMAIL}</a>. Some records may need to be kept, for example order
          records or reports about fraud.
        </p>
      </article>
      <p>
        See also the <Link to="/terms">terms of use</Link> and the <Link to="/policies">house rules</Link>.
      </p>
    </div>
  )
}
