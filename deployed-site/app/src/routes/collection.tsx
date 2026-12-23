import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { money } from '../components/site'
import { collectionAction, getDashboard } from '../server/fn'

export const Route = createFileRoute('/collection')({
  loader: () => getDashboard(),
  component: CollectionPage,
})

function CollectionPage() {
  const data = Route.useLoaderData()
  const [error, setError] = useState('')
  if (!data) return <div className="wrap"><a href="/login">Sign in</a></div>
  return (
    <div className="wrap">
      <h1 className="font-serif text-4xl">Your collection</h1>
      <p className="note">Estimated value is your own number. It is not an appraisal, and RelicMarket does not treat it as one.</p>
      {error ? <p className="error">{error}</p> : null}
      <form
        className="form panel"
        onSubmit={async (event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          const result = await collectionAction({
            data: {
              name: String(form.get('name')),
              purchasePrice: String(form.get('purchase') ?? ''),
              estimatedValue: String(form.get('estimate') ?? ''),
              condition: String(form.get('condition') ?? ''),
              notes: String(form.get('notes') ?? ''),
              isPublic: form.get('isPublic') === 'on',
            },
          })
          if (!result.ok) setError(result.error)
          else window.location.reload()
        }}
      >
        <label>Name<input name="name" required /></label>
        <label>What you paid<input name="purchase" inputMode="decimal" /></label>
        <label>Your estimate, not an appraisal<input name="estimate" inputMode="decimal" /></label>
        <label>Condition<input name="condition" /></label>
        <label>Notes<textarea name="notes" /></label>
        <label><span>Show publicly</span><input name="isPublic" type="checkbox" /></label>
        <button className="btn" type="submit">Add to collection</button>
      </form>
      <ul>
        {data.collection.map((item: { id: string; name: string; estimated_value_cents: number | null; estimate_source: string; purchase_price_cents: number | null }) => (
          <li key={item.id}>
            {item.name} · paid {money(item.purchase_price_cents)} · your estimate {money(item.estimated_value_cents)} ({item.estimate_source.replace('_', ' ')})
          </li>
        ))}
      </ul>
    </div>
  )
}
