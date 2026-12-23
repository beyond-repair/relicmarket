import type { DbOrTrx } from './db/client'
import { id } from './util'

export async function notify(
  db: DbOrTrx,
  input: { userId: string; type: string; title: string; body: string; href?: string },
): Promise<void> {
  const user = await db.selectFrom('users').select('email').where('id', '=', input.userId).executeTakeFirst()
  const now = new Date()
  await db
    .insertInto('notifications')
    .values({
      id: id(),
      user_id: input.userId,
      type: input.type,
      title: input.title,
      body: input.body,
      href: input.href ?? '',
      read_at: null,
      created_at: now,
    })
    .execute()
  if (!user) return
  await db
    .insertInto('email_outbox')
    .values({
      id: id(),
      user_id: input.userId,
      to_email: user.email,
      subject: input.title,
      body: input.body,
      provider: 'outbox',
      status: 'queued',
      created_at: now,
    })
    .execute()
}
