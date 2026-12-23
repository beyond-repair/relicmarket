import { Link, createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { CONTACT_EMAIL, publicRegistrationOpen } from '../market-status'
import { getMarketStatus, registerAccount } from '../server/fn'

export const Route = createFileRoute('/register')({
  loader: () => getMarketStatus(),
  component: RegisterPage,
})

function RegisterPage() {
  const market = Route.useLoaderData()
  const [error, setError] = useState('')
  const [seller, setSeller] = useState(false)
  if (!publicRegistrationOpen(market)) {
    return (
      <div className="wrap">
        <div className="panel" style={{ maxWidth: 520 }}>
          <h1 className="font-serif text-4xl">Sign-ups aren’t open yet</h1>
          <p>
            Buying and selling are not open on RelicMarket yet, so we are not creating new accounts for now. No
            registration details are collected on this page.
          </p>
          <p className="muted">
            Already have an account? <a href="/login">Sign in</a>. Questions:{' '}
            <a href={'mailto:' + CONTACT_EMAIL}>{CONTACT_EMAIL}</a>.
          </p>
        </div>
      </div>
    )
  }
  return (
    <div className="wrap">
      <div className="panel" style={{ maxWidth: 520 }}>
        <h1 className="font-serif text-4xl">Open an account</h1>
        <p className="muted">Buyers and sellers use the same door. Staff roles are not available here.</p>
        {market === 'test' ? (
          <p className="note">RelicMarket is in Stripe test mode. Checkout accepts Stripe test cards only, and no real money is charged.</p>
        ) : null}
        <form
          className="form"
          onSubmit={async (event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const result = await registerAccount({
              data: {
                email: String(form.get('email')),
                password: String(form.get('password')),
                displayName: String(form.get('displayName')),
                accountType: seller ? 'seller' : 'buyer',
                shopName: String(form.get('shopName') ?? ''),
              },
            })
            if (!result.ok) {
              setError(result.error)
              return
            }
            window.location.href = seller ? '/sell/new' : '/'
          }}
        >
          <label>
            Name
            <input name="displayName" required minLength={2} />
          </label>
          <label>
            Email
            <input name="email" type="email" autoComplete="username" required />
          </label>
          <label>
            Password
            <input name="password" type="password" autoComplete="new-password" minLength={10} required />
          </label>
          <label>
            <span>I want to sell</span>
            <input
              type="checkbox"
              checked={seller}
              onChange={(event) => setSeller(event.target.checked)}
            />
          </label>
          {seller ? (
            <label>
              Shop name
              <input name="shopName" required={seller} />
            </label>
          ) : null}
          {error ? <p className="error">{error}</p> : null}
          <p className="muted">
            By creating an account you agree to the <Link to="/terms">terms of use</Link>. See the{' '}
            <Link to="/privacy">privacy policy</Link> for what we store.
          </p>
          <button className="btn" type="submit">
            Create account
          </button>
        </form>
      </div>
    </div>
  )
}
