import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { money } from '../../components/site'
import { feeAction, getAdminPage, moderateAction } from '../../server/fn'

export const Route = createFileRoute('/admin/')({
  loader: () => getAdminPage(),
  component: AdminPage,
})

function AdminPage() {
  const data = Route.useLoaderData()
  const [error, setError] = useState('')
  if (data.forbidden) return <div className="wrap">Staff only.</div>
  const owner = data.actor.roles.includes('owner')
  return (
    <div className="wrap">
      <h1 className="font-serif text-4xl">House ledger</h1>
      <p className="muted">{data.numbers.definition}</p>
      <p>Payments mode: {data.payments}. Live charges are refused in this release.</p>
      {error ? <p className="error">{error}</p> : null}
      <div className="stats">
        <div className="stat"><span>GMV</span><strong>{money(data.numbers.gmvCents)}</strong></div>
        <div className="stat"><span>Commission</span><strong>{money(data.numbers.commissionCents)}</strong></div>
        <div className="stat"><span>Platform revenue</span><strong>{money(data.numbers.platformRevenueCents)}</strong></div>
        <div className="stat"><span>Paid orders</span><strong>{data.numbers.paidOrders}</strong></div>
        <div className="stat"><span>Users</span><strong>{data.numbers.users}</strong></div>
        <div className="stat"><span>Sellers</span><strong>{data.numbers.sellers}</strong></div>
        <div className="stat"><span>Active listings</span><strong>{data.numbers.activeListings}</strong></div>
        <div className="stat"><span>Open disputes</span><strong>{data.numbers.openDisputes}</strong></div>
        <div className="stat"><span>Live auctions</span><strong>{data.numbers.liveAuctions}</strong></div>
      </div>
      {owner ? (
        <form
          className="form panel section"
          onSubmit={async (event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const result = await feeAction({
              data: {
                commissionBps: String(form.get('commissionBps')),
                buyerFeeBps: String(form.get('buyerFeeBps')),
                buyerFeeFixedCents: String(form.get('buyerFeeFixedCents')),
                sellerFeeBps: String(form.get('sellerFeeBps')),
                sellerFeeFixedCents: String(form.get('sellerFeeFixedCents')),
                minPayoutCents: String(form.get('minPayoutCents')),
                payoutHoldHours: String(form.get('payoutHoldHours')),
                processorFeePaidBy: String(form.get('processorFeePaidBy')),
              },
            })
            if (!result.ok) setError(result.error)
            else window.location.reload()
          }}
        >
          <h2>Owner fee settings</h2>
          <p className="muted">Basis points. 700 = 7%. These values are stored, not hardcoded in checkout.</p>
          <label>Commission bps<input name="commissionBps" defaultValue={data.settings.commissionBps} /></label>
          <label>Buyer fee bps<input name="buyerFeeBps" defaultValue={data.settings.buyerFeeBps} /></label>
          <label>Buyer fee fixed cents<input name="buyerFeeFixedCents" defaultValue={data.settings.buyerFeeFixedCents} /></label>
          <label>Seller fee bps<input name="sellerFeeBps" defaultValue={data.settings.sellerFeeBps} /></label>
          <label>Seller fee fixed cents<input name="sellerFeeFixedCents" defaultValue={data.settings.sellerFeeFixedCents} /></label>
          <label>Minimum payout cents<input name="minPayoutCents" defaultValue={data.settings.minPayoutCents} /></label>
          <label>Hold hours after shipment<input name="payoutHoldHours" defaultValue={data.settings.payoutHoldHours} /></label>
          <label>
            Processor fee paid by
            <select name="processorFeePaidBy" defaultValue={data.settings.processorFeePaidBy}>
              <option value="seller">seller</option>
              <option value="platform">platform</option>
            </select>
          </label>
          <button className="btn" type="submit">Save fees</button>
        </form>
      ) : <p>Fee changes are owner-only. Admins can moderate.</p>}
      <section className="section">
        <h2>Users</h2>
        <table className="table">
          <tbody>
            {data.users.map((user: { id: string; email: string; display_name: string; status: string }) => (
              <tr key={user.id}>
                <td>{user.display_name}<br />{user.email}</td>
                <td>{user.status}</td>
                <td>
                  <button type="button" className="btn-ghost" onClick={() => act(user.id, 'suspend', setError)}>Suspend</button>
                  <button type="button" className="btn-ghost" onClick={() => act(user.id, 'ban', setError)}>Ban</button>
                  <button type="button" className="btn-ghost" onClick={() => act(user.id, 'restore', setError)}>Restore</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="section">
        <h2>Reports</h2>
        {data.reports.map((report: { id: string; reason: string; status: string; target_type: string }) => (
          <article key={report.id} className="panel">
            <p>{report.target_type} · {report.reason} · {report.status}</p>
            <button type="button" className="btn-ghost" onClick={() => act(report.id, 'dismiss_report', setError)}>Dismiss</button>
            <button type="button" className="btn-ghost" onClick={() => act(report.id, 'action_report', setError)}>Actioned</button>
          </article>
        ))}
      </section>
      <section className="section">
        <h2>Disputes</h2>
        {data.disputes.map((dispute: { id: string; reason: string; status: string }) => (
          <article key={dispute.id} className="panel">
            <p>{dispute.reason} · {dispute.status}</p>
            {dispute.status === 'open' ? <button type="button" className="btn" onClick={() => act(dispute.id, 'release_dispute', setError)}>Release seller</button> : null}
          </article>
        ))}
      </section>
      <section className="section">
        <h2>Audit</h2>
        <ul>
          {data.audit.map((row: { id: string; action: string; entity_type: string; created_at: string }) => (
            <li key={row.id}>{row.action} · {row.entity_type} · {new Date(row.created_at).toLocaleString()}</li>
          ))}
        </ul>
      </section>
    </div>
  )
}

async function act(id: string, kind: 'suspend' | 'ban' | 'restore' | 'dismiss_report' | 'action_report' | 'release_dispute', setError: (value: string) => void) {
  const result = await moderateAction({ data: { id, kind } })
  if (!result.ok) setError(result.error)
  else window.location.reload()
}
