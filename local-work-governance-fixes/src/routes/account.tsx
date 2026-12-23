import { createFileRoute } from '@tanstack/react-router'
import { getDashboard, logoutAccount } from '../server/fn'

export const Route = createFileRoute('/account')({
  loader: () => getDashboard(),
  component: AccountPage,
})

function AccountPage() {
  const data = Route.useLoaderData()
  if (!data) return <div className="wrap"><a href="/login">Sign in</a></div>
  return (
    <div className="wrap">
      <h1 className="font-serif text-4xl">{data.actor.displayName}</h1>
      <p>{data.actor.email}</p>
      <p>Roles: {data.actor.roles.join(', ')}</p>
      <h2>Notifications</h2>
      <ul>
        {data.notifications.map((note: { id: string; title: string; body: string; href: string }) => (
          <li key={note.id}><a href={note.href || '/account'}>{note.title}</a> — {note.body}</li>
        ))}
      </ul>
      <button
        className="btn-ghost"
        type="button"
        onClick={async () => {
          await logoutAccount()
          window.location.href = '/'
        }}
      >
        Sign out
      </button>
    </div>
  )
}
