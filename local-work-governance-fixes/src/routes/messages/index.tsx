import { createFileRoute } from '@tanstack/react-router'
import { getDashboard } from '../../server/fn'

export const Route = createFileRoute('/messages/')({
  loader: () => getDashboard(),
  component: MessagesPage,
})

function MessagesPage() {
  const data = Route.useLoaderData()
  if (!data) return <div className="wrap"><a href="/login">Sign in</a></div>
  return (
    <div className="wrap">
      <h1 className="font-serif text-4xl">Messages</h1>
      <ul>
        {data.threads.map((thread: { id: string; updated_at: string }) => (
          <li key={thread.id}><a href={`/messages/${thread.id}`}>Conversation · {new Date(thread.updated_at).toLocaleString()}</a></li>
        ))}
      </ul>
    </div>
  )
}
