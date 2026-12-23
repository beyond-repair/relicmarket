import { createFileRoute } from '@tanstack/react-router'
import { money } from '../../components/site'
import { getDashboard } from '../../server/fn'

export const Route = createFileRoute('/orders/')({
  loader: () => getDashboard(),
  component: OrdersPage,
})

function OrdersPage() {
  const data = Route.useLoaderData()
  if (!data) return <div className="wrap"><a href="/login">Sign in</a></div>
  return (
    <div className="wrap">
      <h1 className="font-serif text-4xl">Orders</h1>
      <table className="table">
        <tbody>
          {data.orders.map((order: { id: string; status: string; total_cents: number; commission_cents: number; seller_net_cents: number }) => (
            <tr key={order.id}>
              <td><a href={`/orders/${order.id}`}>{order.id.slice(0, 8)}</a></td>
              <td>{order.status}</td>
              <td>{money(order.total_cents)}</td>
              <td>Commission {money(order.commission_cents)}</td>
              <td>Seller net {money(order.seller_net_cents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
