import { createFileRoute } from '@tanstack/react-router'
import { searchPage } from '../server/fn'
import { ProductCard } from '../components/site'

export const Route = createFileRoute('/c/$slug')({
  loader: ({ params }) => searchPage({ data: { category: params.slug, sort: 'newest' } }),
  component: CategoryPage,
})

function CategoryPage() {
  const { slug } = Route.useParams()
  const data = Route.useLoaderData()
  const parent = data.categories.find((category: { slug: string }) => category.slug === slug)
  return (
    <div className="wrap">
      <h1 className="font-serif text-4xl">{parent?.name ?? slug}</h1>
      {parent ? (
        <div className="category-grid">
          {parent.children.map((child: { slug: string; name: string }) => (
            <a key={child.slug} className="category-tile" href={`/search?category=${child.slug}`}>
              <strong>{child.name}</strong>
            </a>
          ))}
        </div>
      ) : null}
      <div className="card-grid" style={{ marginTop: '1rem' }}>
        {data.rows.map((item: { id: string; title: string; asking_price_cents: number | null; coverKey: string | null; is_demo: boolean }) => (
          <ProductCard key={item.id} item={item} />
        ))}
      </div>
    </div>
  )
}
