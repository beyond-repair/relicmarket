import type { DbOrTrx } from './db/client'
import type { Role, UserStatus } from './db/types'
import { AppError } from './errors'
import { hitRateLimit } from './rate'
import { hashPassword, id, randomToken, sha256, slugify, verifyPassword } from './util'

export type Actor = {
  id: string
  email: string
  displayName: string
  status: UserStatus
  roles: Role[]
  shopSlug: string | null
  shopName: string | null
  verifiedBadge: boolean
}

const SESSION_DAYS = 30

export function assertActive(actor: Actor): void {
  if (actor.status === 'suspended') throw new AppError('suspended', 'This account is suspended.', 403)
  if (actor.status === 'banned') throw new AppError('banned', 'This account is banned.', 403)
}

export function hasRole(actor: Actor, role: Role): boolean {
  return actor.roles.includes(role)
}

export function assertStaff(actor: Actor): void {
  assertActive(actor)
  if (!hasRole(actor, 'admin') && !hasRole(actor, 'owner')) {
    throw new AppError('forbidden', 'Staff access is required.', 403)
  }
}

export function assertOwner(actor: Actor): void {
  assertActive(actor)
  if (!hasRole(actor, 'owner')) throw new AppError('forbidden', 'Owner access is required.', 403)
}

export function assertSeller(actor: Actor): void {
  assertActive(actor)
  if (!hasRole(actor, 'seller')) throw new AppError('forbidden', 'A seller account is required.', 403)
}

export async function loadActor(db: DbOrTrx, userId: string): Promise<Actor | null> {
  const user = await db.selectFrom('users').selectAll().where('id', '=', userId).executeTakeFirst()
  if (!user) return null
  const roles = await db.selectFrom('user_roles').select('role').where('user_id', '=', userId).execute()
  const shop = await db
    .selectFrom('seller_profiles')
    .select(['shop_slug', 'shop_name', 'verified_badge'])
    .where('user_id', '=', userId)
    .executeTakeFirst()
  return {
    id: user.id,
    email: user.email,
    displayName: user.display_name,
    status: user.status,
    roles: roles.map((row) => row.role),
    shopSlug: shop?.shop_slug ?? null,
    shopName: shop?.shop_name ?? null,
    verifiedBadge: shop?.verified_badge ?? false,
  }
}

export async function userFromSessionToken(db: DbOrTrx, token: string | undefined): Promise<Actor | null> {
  if (!token) return null
  const session = await db
    .selectFrom('sessions')
    .selectAll()
    .where('token_hash', '=', sha256(token))
    .where('expires_at', '>', new Date())
    .executeTakeFirst()
  if (!session) return null
  const actor = await loadActor(db, session.user_id)
  if (!actor || actor.status !== 'active') return null
  return actor
}

async function uniqueSlug(db: DbOrTrx, shopName: string): Promise<string> {
  const base = slugify(shopName)
  for (let i = 0; i < 5; i++) {
    const candidate = i === 0 ? base : `${base}-${id().slice(0, 6)}`
    const taken = await db
      .selectFrom('seller_profiles')
      .select('user_id')
      .where('shop_slug', '=', candidate)
      .executeTakeFirst()
    if (!taken) return candidate
  }
  return `${base}-${id().slice(0, 8)}`
}

export async function register(
  db: DbOrTrx,
  input: {
    email: string
    password: string
    displayName: string
    accountType: 'buyer' | 'seller'
    shopName?: string
    ip?: string
  },
): Promise<{ actor: Actor; token: string }> {
  if (input.ip) await hitRateLimit(db, `register:${input.ip}`, 8, 3600)
  const email = input.email.trim().toLowerCase()
  const existing = await db.selectFrom('users').select('id').where('email', '=', email).executeTakeFirst()
  if (existing) throw new AppError('email_taken', 'An account with that email already exists.', 409)
  if (input.accountType === 'seller' && !input.shopName?.trim()) {
    throw new AppError('shop_required', 'Sellers need a shop name.')
  }
  const userId = id()
  const now = new Date()
  await db
    .insertInto('users')
    .values({
      id: userId,
      email,
      password_hash: await hashPassword(input.password),
      display_name: input.displayName.trim(),
      status: 'active',
      created_at: now,
      updated_at: now,
    })
    .execute()
  await db
    .insertInto('user_profiles')
    .values({ user_id: userId, bio: '', location: '', avatar_key: null, created_at: now, updated_at: now })
    .execute()
  await db.insertInto('buyer_profiles').values({ user_id: userId, created_at: now }).execute()
  await db
    .insertInto('user_roles')
    .values({ user_id: userId, role: 'buyer', granted_by: null, created_at: now })
    .execute()
  if (input.accountType === 'seller') {
    await db
      .insertInto('user_roles')
      .values({ user_id: userId, role: 'seller', granted_by: null, created_at: now })
      .execute()
    await db
      .insertInto('seller_profiles')
      .values({
        user_id: userId,
        shop_name: input.shopName!.trim(),
        shop_slug: await uniqueSlug(db, input.shopName!.trim()),
        description: '',
        verified_badge: false,
        is_featured: false,
        vacation_mode: false,
        ships_from: '',
        stripe_account_id: null,
        stripe_charges_enabled: false,
        stripe_payouts_enabled: false,
        created_at: now,
        updated_at: now,
      })
      .execute()
  }
  const token = await createSession(db, userId, input.ip)
  const actor = await loadActor(db, userId)
  if (!actor) throw new AppError('register_failed', 'Could not create the account.', 500)
  return { actor, token }
}

export async function login(
  db: DbOrTrx,
  input: { email: string; password: string; ip?: string },
): Promise<{ actor: Actor; token: string }> {
  const email = input.email.trim().toLowerCase()
  if (input.ip) await hitRateLimit(db, `login:${input.ip}:${email}`, 10, 900)
  const user = await db.selectFrom('users').selectAll().where('email', '=', email).executeTakeFirst()
  const dummy = 'scrypt$4096$8$1$aaaaaaaaaaaaaaaaaaaaaa$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  const ok = await verifyPassword(input.password, user?.password_hash ?? dummy)
  if (!user || !ok) throw new AppError('invalid_login', 'Email or password is incorrect.', 401)
  if (user.status !== 'active') {
    throw new AppError('inactive', 'This account cannot sign in.', 403)
  }
  const token = await createSession(db, user.id, input.ip)
  const actor = await loadActor(db, user.id)
  if (!actor) throw new AppError('invalid_login', 'Email or password is incorrect.', 401)
  return { actor, token }
}

async function createSession(db: DbOrTrx, userId: string, ip?: string): Promise<string> {
  const token = randomToken()
  const now = new Date()
  await db
    .insertInto('sessions')
    .values({
      id: id(),
      user_id: userId,
      token_hash: sha256(token),
      expires_at: new Date(now.getTime() + SESSION_DAYS * 86400_000),
      user_agent: null,
      ip: ip ?? null,
      created_at: now,
    })
    .execute()
  return token
}

export async function logout(db: DbOrTrx, token: string | undefined): Promise<void> {
  if (!token) return
  await db.deleteFrom('sessions').where('token_hash', '=', sha256(token)).execute()
}

export async function setUserStatus(
  db: DbOrTrx,
  actor: Actor,
  userId: string,
  status: UserStatus,
): Promise<void> {
  assertStaff(actor)
  if (actor.id === userId) throw new AppError('forbidden', 'You cannot change your own status.', 403)
  const target = await loadActor(db, userId)
  if (!target) throw new AppError('not_found', 'User not found.', 404)
  if (hasRole(target, 'owner') && !hasRole(actor, 'owner')) {
    throw new AppError('forbidden', 'Admins cannot change the owner.', 403)
  }
  if (hasRole(target, 'owner') && status !== 'active') {
    throw new AppError('forbidden', 'The owner account cannot be suspended from the dashboard.', 403)
  }
  await db.updateTable('users').set({ status, updated_at: new Date() }).where('id', '=', userId).execute()
  if (status !== 'active') {
    await db.deleteFrom('sessions').where('user_id', '=', userId).execute()
  }
  const { audit } = await import('./audit')
  await audit(db, actor.id, `user.${status}`, 'user', userId, {})
}

export async function grantAdmin(db: DbOrTrx, actor: Actor, userId: string): Promise<void> {
  assertOwner(actor)
  const target = await loadActor(db, userId)
  if (!target) throw new AppError('not_found', 'User not found.', 404)
  if (hasRole(target, 'admin')) return
  await db
    .insertInto('user_roles')
    .values({ user_id: userId, role: 'admin', granted_by: actor.id, created_at: new Date() })
    .execute()
  const { audit } = await import('./audit')
  await audit(db, actor.id, 'user.grant_admin', 'user', userId, {})
}

export async function revokeAdmin(db: DbOrTrx, actor: Actor, userId: string): Promise<void> {
  assertOwner(actor)
  if (actor.id === userId) throw new AppError('forbidden', 'You cannot remove your own admin access.', 403)
  await db.deleteFrom('user_roles').where('user_id', '=', userId).where('role', '=', 'admin').execute()
  const { audit } = await import('./audit')
  await audit(db, actor.id, 'user.revoke_admin', 'user', userId, {})
}

export async function becomeSeller(db: DbOrTrx, actor: Actor, shopName: string): Promise<Actor> {
  assertActive(actor)
  if (hasRole(actor, 'seller')) {
    const current = await loadActor(db, actor.id)
    if (!current) throw new AppError('not_found', 'User not found.', 404)
    return current
  }
  const now = new Date()
  await db
    .insertInto('user_roles')
    .values({ user_id: actor.id, role: 'seller', granted_by: null, created_at: now })
    .execute()
  await db
    .insertInto('seller_profiles')
    .values({
      user_id: actor.id,
      shop_name: shopName.trim(),
      shop_slug: await uniqueSlug(db, shopName.trim()),
      description: '',
      verified_badge: false,
      is_featured: false,
      vacation_mode: false,
      ships_from: '',
      stripe_account_id: null,
      stripe_charges_enabled: false,
      stripe_payouts_enabled: false,
      created_at: now,
      updated_at: now,
    })
    .execute()
  const next = await loadActor(db, actor.id)
  if (!next) throw new AppError('not_found', 'User not found.', 404)
  return next
}
