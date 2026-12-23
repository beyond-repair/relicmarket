import { createFileRoute } from '@tanstack/react-router'
import { ProductCard } from '../components/site'
import { searchPage } from '../server/fn'

function text(value: unknown) {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

export const Route = createFileRoute('/search')({
  validateSearch: (search: Record<string, unknown>) => ({
    q: text(search.q),
    category: text(search.category),
    condition: text(search.condition),
    min: text(search.min),
    max: text(search.max),
    type: text(search.type),
    sort: text(search.sort),
    year: text(search.year),
    brand: text(search.brand),
    location: text(search.location),
    grading: text(search.grading),
    grade: text(search.grade),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => searchPage({ data: deps }),
  component: SearchPage,
})

function SearchPage() {
  const search = Route.useSearch()
  const data = Route.useLoaderData()
  return (
    <div className="wrap">
      <h1 className="font-serif text-4xl">Search</h1>
      <form className="form panel" action="/search" method="get">
        <label>
          Name
          <input name="q" defaultValue={search.q ?? ''} />
        </label>
        <label>
          Category
          <select name="category" defaultValue={search.category ?? ''}>
            <option value="">All</option>
            {data.categories.flatMap((category: { name: string; slug: string; children: Array<{ name: string; slug: string }> }) => [
              <option key={category.slug} value={category.slug}>
                {category.name}
              </option>,
              ...category.children.map((child) => (
                <option key={child.slug} value={child.slug}>
                  {category.name} / {child.name}
                </option>
              )),
            ])}
          </select>
        </label>
        <label>
          Condition
          <select name="condition" defaultValue={search.condition ?? ''}>
            <option value="">Any</option>
            {['Mint', 'Near Mint', 'Excellent', 'Very Good', 'Good', 'Fair', 'Poor', 'For Parts / Restoration'].map((condition) => (
              <option key={condition}>{condition}</option>
            ))}
          </select>
        </label>
        <label>
          Sort
          <select name="sort" defaultValue={search.sort ?? 'newest'}>
            <option value="newest">Newest</option>
            <option value="price_asc">Lowest price</option>
            <option value="price_desc">Highest price</option>
            <option value="popular">Most watched</option>
            <option value="ending_soon">Ending soon</option>
            <option value="recently_sold">Recently sold</option>
          </select>
        </label>
        <label>
          Minimum price
          <input name="min" defaultValue={search.min ?? ''} inputMode="decimal" />
        </label>
        <label>
          Maximum price
          <input name="max" defaultValue={search.max ?? ''} inputMode="decimal" />
        </label>
        <label>
          Year
          <input name="year" defaultValue={search.year ?? ''} />
        </label>
        <label>
          Brand
          <input name="brand" defaultValue={search.brand ?? ''} />
        </label>
        <label>
          Location
          <input name="location" defaultValue={search.location ?? ''} />
        </label>
        <label>
          Grading company
          <input name="grading" defaultValue={search.grading ?? ''} />
        </label>
        <label>
          Grade
          <input name="grade" defaultValue={search.grade ?? ''} />
        </label>
        <label>
          Sale type
          <select name="type" defaultValue={search.type ?? ''}>
            <option value="">Any</option>
            <option value="fixed">Fixed price</option>
            <option value="auction">Auction</option>
          </select>
        </label>
        <button className="btn" type="submit">
          Apply
        </button>
      </form>
      <div className="card-grid" style={{ marginTop: '1rem' }}>
        {data.rows.map((item: { id: string; title: string; asking_price_cents: number | null; coverKey: string | null; condition: string; shop_name: string; is_demo: boolean; listing_type: string }) => (
          <ProductCard key={item.id} item={item} />
        ))}
      </div>
      {data.rows.length === 0 ? <p className="muted">No listings match.</p> : null}
    </div>
  )
}
