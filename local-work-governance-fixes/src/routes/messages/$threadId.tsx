import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { getThread, messageAction } from '../../server/fn'

export const Route = createFileRoute('/messages/$threadId')({
  loader: ({ params }) => getThread({ data: { id: params.threadId } }),
  component: ThreadPage,
})

function ThreadPage() {
  const data = Route.useLoaderData()
  const [error, setError] = useState('')
  if (!data) return <div className="wrap">Conversation not available.</div>
  return (
    <div className="wrap">
      <h1 className="font-serif text-4xl">Conversation</h1>
      {data.messages.map((message: { id: string; body: string; sender_id: string }) => (
        <article key={message.id} className="panel">
          <p>{message.body}</p>
          <p className="muted">{message.sender_id === data.viewerId ? 'You' : 'Them'}</p>
        </article>
      ))}
      {error ? <p className="error">{error}</p> : null}
      <form
        className="form"
        onSubmit={async (event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          const result = await messageAction({ data: { threadId: data.thread.id, body: String(form.get('body')) } })
          if (!result.ok) setError(result.error)
          else window.location.reload()
        }}
      >
        <textarea name="body" required />
        <button className="btn" type="submit">Reply</button>
      </form>
    </div>
  )
}
