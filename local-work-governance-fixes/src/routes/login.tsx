import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { publicRegistrationOpen } from '../market-status'
import { getMarketStatus, loginAccount } from '../server/fn'

export const Route = createFileRoute('/login')({
  loader: () => getMarketStatus(),
  component: LoginPage,
})

function LoginPage() {
  const market = Route.useLoaderData()
  const [error, setError] = useState('')
  return (
    <div className="wrap">
      <div className="panel" style={{ maxWidth: 460 }}>
        <h1 className="font-serif text-4xl">Sign in</h1>
        <form
          className="form"
          onSubmit={async (event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const result = await loginAccount({ data: { email: String(form.get('email')), password: String(form.get('password')) } })
            if (!result.ok) {
              setError(result.error)
              return
            }
            window.location.href = '/'
          }}
        >
          <label>
            Email
            <input name="email" type="email" autoComplete="username" required />
          </label>
          <label>
            Password
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          {error ? <p className="error">{error}</p> : null}
          <button className="btn" type="submit">
            Enter
          </button>
          <a href="/register">{publicRegistrationOpen(market) ? 'Create an account' : 'Sign-ups aren’t open yet'}</a>
        </form>
      </div>
    </div>
  )
}
