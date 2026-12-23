import { sql } from 'kysely'
import type { Actor } from './auth'
import { assertOwner, assertStaff } from './auth'
import { audit } from './audit'
import { jsonb  } from './db/client'
import type {DbOrTrx} from './db/client';
import { AppError } from './errors'
import { DEFAULT_POLICIES } from './policies'
import { id, slugify } from './util'

export async function updateFeeSettings(
  db: DbOrTrx,
  actor: Actor,
  input: {
    commissionBps: number
    buyerFeeBps: number
    buyerFeeFixedCents: number
    sellerFeeBps: number
    sellerFeeFixedCents: number
    minPayoutCents: number
    payoutHoldHours: number
    processorFeePaidBy: 'seller' | 'platform'
  },
): Promise<void> {
  assertOwner(actor)
  for (const [name, value] of Object.entries(input)) {
    if (!Number.isInteger(value) && name !== 'processorFeePaidBy') {
      throw new AppError('invalid_settings', 'Fee settings must be integers.')
    }
  }
  if (input.commissionBps < 0 || input.commissionBps > 5000) throw new AppError('invalid_settings', 'Commission must be between 0 and 50%.')
  await db
    .updateTable('marketplace_settings')
    .set({
      commission_bps: input.commissionBps,
      buyer_fee_bps: input.buyerFeeBps,
      buyer_fee_fixed_cents: input.buyerFeeFixedCents,
      seller_fee_bps: input.sellerFeeBps,
      seller_fee_fixed_cents: input.sellerFeeFixedCents,
      min_payout_cents: input.minPayoutCents,
      payout_hold_hours: input.payoutHoldHours,
      processor_fee_paid_by: input.processorFeePaidBy,
      updated_at: new Date(),
      updated_by: actor.id,
    })
    .where('id', '=', 1)
    .execute()
  await audit(db, actor.id, 'settings.fees', 'marketplace_settings', '1', input)
}

export async function updatePolicies(db: DbOrTrx, actor: Actor, policies: Partial<typeof DEFAULT_POLICIES>): Promise<void> {
  assertOwner(actor)
  const current = await db.selectFrom('marketplace_settings').select('policies').where('id', '=', 1).executeTakeFirstOrThrow()
  const merged = { ...DEFAULT_POLICIES, ...(typeof current.policies === 'object' && current.policies ? (current.policies) : {}), ...policies }
  await db.updateTable('marketplace_settings').set({ policies: jsonb(merged), updated_at: new Date(), updated_by: actor.id }).where('id', '=', 1).execute()
  await audit(db, actor.id, 'settings.policies', 'marketplace_settings', '1', {})
}

export async function saveCategory(
  db: DbOrTrx,
  actor: Actor,
  input: { id?: string; name: string; parentId?: string | null; sortOrder?: number; active?: boolean },
): Promise<string> {
  assertStaff(actor)
  const now = new Date()
  if (input.id) {
    await db
      .updateTable('categories')
      .set({
        name: input.name.trim(),
        parent_id: input.parentId ?? null,
        sort_order: input.sortOrder ?? 0,
        active: input.active ?? true,
        updated_at: now,
      })
      .where('id', '=', input.id)
      .execute()
    await audit(db, actor.id, 'category.update', 'category', input.id, { name: input.name })
    return input.id
  }
  const categoryId = id()
  const slugBase = slugify(input.name)
  await db
    .insertInto('categories')
    .values({
      id: categoryId,
      parent_id: input.parentId ?? null,
      name: input.name.trim(),
      slug: `${slugBase}-${categoryId.slice(0, 6)}`,
      description: '',
      sort_order: input.sortOrder ?? 0,
      active: input.active ?? true,
      created_at: now,
      updated_at: now,
    })
    .execute()
  await audit(db, actor.id, 'category.create', 'category', categoryId, { name: input.name })
  return categoryId
}

export async function featureSeller(db: DbOrTrx, actor: Actor, sellerId: string, featured: boolean, verified: boolean): Promise<void> {
  assertStaff(actor)
  await db
    .updateTable('seller_profiles')
    .set({ is_featured: featured, verified_badge: verified, updated_at: new Date() })
    .where('user_id', '=', sellerId)
    .execute()
  await audit(db, actor.id, 'seller.feature', 'seller', sellerId, { featured, verified })
}

export async function createPromotion(
  db: DbOrTrx,
  actor: Actor,
  input: { listingId?: string | null; placement: 'featured' | 'rare_finds' | 'homepage_banner' | 'ending_soon_boost'; title: string; body?: string; href?: string; days: number },
): Promise<string> {
  assertStaff(actor)
  const promoId = id()
  const now = new Date()
  await db
    .insertInto('promotions')
    .values({
      id: promoId,
      listing_id: input.listingId ?? null,
      placement: input.placement,
      title: input.title,
      body: input.body ?? '',
      href: input.href ?? '',
      starts_at: now,
      ends_at: new Date(now.getTime() + input.days * 86400_000),
      active: true,
      created_by: actor.id,
      created_at: now,
    })
    .execute()
  await audit(db, actor.id, 'promotion.create', 'promotion', promoId, { placement: input.placement })
  return promoId
}

export async function analytics(db: DbOrTrx, actor: Actor) {
  assertStaff(actor)
  const gmv = await db
    .selectFrom('orders')
    .select((eb) => eb.fn.sum<number>('subtotal_cents').as('gmv'))
    .select((eb) => eb.fn.sum<number>('commission_cents').as('commission'))
    .select((eb) => eb.fn.sum<number>('platform_revenue_cents').as('platform'))
    .select((eb) => eb.fn.countAll<number>().as('orders'))
    .where('paid_at', 'is not', null)
    .where('status', 'not in', ['canceled', 'refunded'])
    .executeTakeFirst()
  const users = await db.selectFrom('users').select((eb) => eb.fn.countAll<number>().as('count')).executeTakeFirst()
  const sellers = await db.selectFrom('seller_profiles').select((eb) => eb.fn.countAll<number>().as('count')).executeTakeFirst()
  const activeListings = await db
    .selectFrom('listings')
    .select((eb) => eb.fn.countAll<number>().as('count'))
    .where('status', '=', 'active')
    .executeTakeFirst()
  const openDisputes = await db
    .selectFrom('disputes')
    .select((eb) => eb.fn.countAll<number>().as('count'))
    .where('status', '=', 'open')
    .executeTakeFirst()
  const pendingOrders = await db
    .selectFrom('orders')
    .select((eb) => eb.fn.countAll<number>().as('count'))
    .where('status', '=', 'pending_payment')
    .executeTakeFirst()
  const liveAuctions = await db
    .selectFrom('auctions')
    .select((eb) => eb.fn.countAll<number>().as('count'))
    .where('status', '=', 'live')
    .executeTakeFirst()
  const categories = await db
    .selectFrom('order_items')
    .innerJoin('listings', 'listings.id', 'order_items.listing_id')
    .innerJoin('orders', 'orders.id', 'order_items.order_id')
    .innerJoin('categories', 'categories.id', 'listings.category_id')
    .select(['categories.name'])
    .select((eb) => eb.fn.sum<number>('order_items.unit_price_cents').as('cents'))
    .where('orders.paid_at', 'is not', null)
    .groupBy('categories.name')
    .orderBy(sql`sum(order_items.unit_price_cents) desc`)
    .limit(8)
    .execute()
  return {
    definition: 'GMV is the item subtotal of paid orders that are not canceled or refunded. Commission is stored separately from processor fees.',
    gmvCents: Number(gmv?.gmv ?? 0),
    commissionCents: Number(gmv?.commission ?? 0),
    platformRevenueCents: Number(gmv?.platform ?? 0),
    paidOrders: Number(gmv?.orders ?? 0),
    users: Number(users?.count ?? 0),
    sellers: Number(sellers?.count ?? 0),
    activeListings: Number(activeListings?.count ?? 0),
    openDisputes: Number(openDisputes?.count ?? 0),
    pendingOrders: Number(pendingOrders?.count ?? 0),
    liveAuctions: Number(liveAuctions?.count ?? 0),
    categories: categories.map((row) => ({ name: row.name, cents: Number(row.cents) })),
  }
}
