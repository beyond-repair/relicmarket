import { Link, createFileRoute } from '@tanstack/react-router'
import { CONTACT_EMAIL } from '../market-status'
import { getPolicies } from '../server/fn'

export const Route = createFileRoute('/policies')({
  loader: () => getPolicies(),
  component: PoliciesPage,
})

function PoliciesPage() {
  const policies = Route.useLoaderData()
  return (
    <div className="wrap">
      <h1 className="font-serif text-4xl">House rules</h1>
      <article className="panel"><h2>Counterfeits</h2><p>{policies.counterfeit}</p></article>
      <article className="panel"><h2>Stolen property</h2><p>{policies.stolen}</p></article>
      <article className="panel"><h2>Fraud</h2><p>{policies.fraud}</p></article>
      <article className="panel"><h2>Prohibited items</h2><p>{policies.prohibited}</p></article>
      <p>
        See also the <Link to="/privacy">privacy policy</Link> and <Link to="/terms">terms of use</Link>. Contact:{' '}
        <a href={'mailto:' + CONTACT_EMAIL}>{CONTACT_EMAIL}</a>
      </p>
    </div>
  )
}
