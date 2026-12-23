import { register } from '../src/server/auth'
import { closeDb, getDb } from '../src/server/db/client'

const email = process.env.OWNER_EMAIL?.trim().toLowerCase()
const password = process.env.OWNER_PASSWORD
const name = process.env.OWNER_NAME?.trim() || 'William Ware'
if (!email || !password || password.length < 10) {
  console.error('Set OWNER_EMAIL and OWNER_PASSWORD (10+ characters) in the environment.')
  process.exit(1)
}
const db = getDb()
const existing = await db.selectFrom('users').select('id').where('email', '=', email).executeTakeFirst()
let userId = existing?.id
if (!userId) {
  const created = await register(db, {
    email,
    password,
    displayName: name,
    accountType: 'buyer',
  })
  userId = created.actor.id
}
const now = new Date()
for (const role of ['owner', 'admin'] as const) {
  const row = await db
    .selectFrom('user_roles')
    .select('role')
    .where('user_id', '=', userId)
    .where('role', '=', role)
    .executeTakeFirst()
  if (!row) {
    await db.insertInto('user_roles').values({ user_id: userId, role, granted_by: userId, created_at: now }).execute()
  }
}
await closeDb()
console.log(`owner ready for ${email}`)
