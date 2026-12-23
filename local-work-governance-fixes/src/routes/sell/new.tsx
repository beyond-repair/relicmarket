import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { createListingAction, getMarketStatus, getSellForm } from '../../server/fn'

export const Route = createFileRoute('/sell/new')({
  loader: async () => {
    const [data, market] = await Promise.all([getSellForm(), getMarketStatus()])
    return { ...data, market }
  },
  component: NewListing,
})

function NewListing() {
  const data = Route.useLoaderData()
  const [error, setError] = useState('')
  const [keys, setKeys] = useState<string[]>([])
  const [categoryId, setCategoryId] = useState('')
  const parentId = data.categories.find((category: { id: string; children: Array<{ id: string }> }) =>
    category.children.some((child) => child.id === categoryId),
  )?.id
  const attrs = data.attributes.filter(
    (attr: { category_id: string }) => attr.category_id === categoryId || attr.category_id === parentId,
  )
  return (
    <div className="wrap">
      <h1 className="font-serif text-4xl">List a piece</h1>
      {data.market === 'closed' ? (
        <p className="note">
          Buying and selling are not open yet. Publishing a listing needs a signed-in seller account. A listing published now
          cannot be sold, and buyers cannot pay for it, until payments open.
        </p>
      ) : data.market === 'test' ? (
        <p className="note">RelicMarket is in Stripe test mode. Buyers can check out with Stripe test cards only, and no real money is charged.</p>
      ) : null}
      <form
        className="form panel"
        onSubmit={async (event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          const attributes: Record<string, string> = {}
          for (const attr of attrs) attributes[attr.attr_key] = String(form.get(`attr_${attr.attr_key}`) ?? '')
          const result = await createListingAction({
            data: {
              title: String(form.get('title')),
              description: String(form.get('description')),
              categoryId: String(form.get('categoryId')),
              brand: String(form.get('brand') ?? ''),
              condition: String(form.get('condition')),
              productionYear: String(form.get('year') ?? ''),
              authenticityStatus: String(form.get('authenticity')),
              certificationNumber: String(form.get('certification') ?? ''),
              quantity: String(form.get('quantity') ?? '1'),
              askingPrice: String(form.get('price') ?? ''),
              minOffer: String(form.get('minOffer') ?? ''),
              listingType: String(form.get('listingType')),
              locationText: String(form.get('location') ?? ''),
              shipping: String(form.get('shipping') ?? '0'),
              sellerNotes: String(form.get('notes') ?? ''),
              attributes,
              imageKeys: keys,
              durationDays: Number(form.get('duration') ?? 7),
              startPrice: String(form.get('start') ?? ''),
              reserve: String(form.get('reserve') ?? ''),
              publish: true,
            },
          })
          if (!result.ok) setError(result.error)
          else window.location.href = `/listing/${result.id}`
        }}
      >
        <label>
          Title
          <input name="title" required minLength={3} />
        </label>
        <label>
          Description
          <textarea name="description" required minLength={10} />
        </label>
        <label>
          Category
          <select name="categoryId" required value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
            <option value="">Choose a shelf</option>
            {data.categories.flatMap((category: { name: string; children: Array<{ id: string; name: string }> }) =>
              category.children.map((child) => (
                <option key={child.id} value={child.id}>
                  {category.name} / {child.name}
                </option>
              )),
            )}
          </select>
        </label>
        {attrs.map((attr: { attr_key: string; label: string; field_type: string; options: string[] | null; required: boolean }) => (
          <label key={attr.attr_key}>
            {attr.label}
            {attr.field_type === 'select' ? (
              <select name={`attr_${attr.attr_key}`} required={attr.required}>
                <option value="">Choose</option>
                {(Array.isArray(attr.options) ? attr.options : []).map((option) => (
                  <option key={option}>{option}</option>
                ))}
              </select>
            ) : (
              <input name={`attr_${attr.attr_key}`} required={attr.required} />
            )}
          </label>
        ))}
        <label>
          Brand / manufacturer
          <input name="brand" />
        </label>
        <label>
          Condition
          <select name="condition" defaultValue="Good">
            {['Mint', 'Near Mint', 'Excellent', 'Very Good', 'Good', 'Fair', 'Poor', 'For Parts / Restoration'].map((condition) => (
              <option key={condition}>{condition}</option>
            ))}
          </select>
        </label>
        <label>
          Year
          <input name="year" inputMode="numeric" />
        </label>
        <label>
          Authenticity
          <select name="authenticity" defaultValue="seller_described">
            <option value="seller_described">Seller-described</option>
            <option value="third_party_authenticated">Third-party authenticated</option>
          </select>
        </label>
        <label>
          Certification number
          <input name="certification" />
        </label>
        <label>
          Sale type
          <select name="listingType" defaultValue="fixed">
            <option value="fixed">Fixed price</option>
            <option value="auction">Auction</option>
          </select>
        </label>
        <label>
          Asking price
          <input name="price" inputMode="decimal" />
        </label>
        <label>
          Minimum offer
          <input name="minOffer" inputMode="decimal" />
        </label>
        <label>
          Quantity
          <input name="quantity" defaultValue="1" inputMode="numeric" />
        </label>
        <label>
          Auction start price
          <input name="start" inputMode="decimal" />
        </label>
        <label>
          Reserve (hidden until met)
          <input name="reserve" inputMode="decimal" />
        </label>
        <label>
          Auction length
          <select name="duration" defaultValue="7">
            <option value="1">1 day</option>
            <option value="3">3 days</option>
            <option value="5">5 days</option>
            <option value="7">7 days</option>
            <option value="10">10 days</option>
          </select>
        </label>
        <label>
          Ships from
          <input name="location" />
        </label>
        <label>
          Domestic shipping
          <input name="shipping" defaultValue="0" inputMode="decimal" />
        </label>
        <label>
          Seller notes
          <textarea name="notes" />
        </label>
        <label>
          Photos
          <input
            type="file"
            accept="image/*"
            capture="environment"
            multiple
            onChange={async (event) => {
              const files = event.target.files
              if (!files) return
              const next = [...keys]
              for (const file of files) {
                const body = new FormData()
                body.set('file', file)
                const response = await fetch('/api/uploads', { method: 'POST', body })
                const json = (await response.json()) as { key?: string; error?: string }
                if (!response.ok || !json.key) {
                  setError(json.error ?? 'Upload failed')
                  return
                }
                next.push(json.key)
              }
              setKeys(next)
            }}
          />
        </label>
        <p className="muted">{keys.length} photo{keys.length === 1 ? '' : 's'} ready</p>
        {error ? <p className="error">{error}</p> : null}
        <button className="btn" type="submit">
          Publish
        </button>
      </form>
    </div>
  )
}
