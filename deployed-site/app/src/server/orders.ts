import { sql } from 'kysely'
import type { Actor } from './auth'
import { assertActive, assertSeller } from './auth'
import { jsonb  } from './db/client'
import type {DbOrTrx} from './db/client';
import { AppError } from './errors'
import { calculateFees } from './money'
import { notify } from './notify'
import { getSettings, toFeeSettings } from './settings'
import { id } from './util'

export type OrderLine = {
  listingId: string
  title: string
  quantity: number
  unitPriceCents: number
}

export async function createPendingOrder(
  db: DbOrTrx,
  input: {
    buyerId: string
    sellerId: string
    source: 'cart' | 'offer' | 'auction'
    lines: OrderLine[]
    shippingCents: number
    offerId?: string | null
    auctionId?: string | null
    idempotencyKey?: string | null
    addressId?: string | null
    shippingAddress?: unknown
  },
): Promise<string> {
  if (input.buyerId === input.sellerId) throw new AppError('forbidden', 'You cannot buy your own listing.', 403)
  if (input.lines.length === 0) throw new AppError('empty_order', 'The order has no items.')
  if (input.idempotencyKey) {
    const existing = await db
      .selectFrom('orders')
      .select('id')
      .where('idempotency_key', '=', input.idempotencyKey)
      .executeTakeFirst()
    if (existing) return existing.id
  }
  let subtotal = 0
  for (const line of input.lines) {
    if (!Number.isInteger(line.quantity) || line.quantity < 1) throw new AppError('invalid_qty', 'Invalid quantity.')
    if (!Number.isInteger(line.unitPriceCents) || line.unitPriceCents < 0) {
      throw new AppError('invalid_price', 'Invalid price.')
    }
    const inventory = await db
      .selectFrom('inventory')
      .selectAll()
      .where('listing_id', '=', line.listingId)
      .forUpdate()
      .executeTakeFirst()
    if (!inventory) throw new AppError('not_found', 'Inventory is missing for a listing.', 404)
    const available = inventory.quantity_on_hand - inventory.quantity_reserved
    if (available < line.quantity) throw new AppError('out_of_stock', 'That item is no longer available.', 409)
    await db
      .updateTable('inventory')
      .set({ quantity_reserved: inventory.quantity_reserved + line.quantity })
      .where('listing_id', '=', line.listingId)
      .execute()
    subtotal += line.unitPriceCents * line.quantity
  }
  const settings = await getSettings(db)
  const fees = calculateFees({
    itemCents: subtotal,
    shippingCents: input.shippingCents,
    settings: toFeeSettings(settings),
    processorFeeCents: null,
  })
  const now = new Date()
  const orderId = id()
  const reserveMs = input.source === 'auction' ? 3 * 86400_000 : 30 * 60_000
  await db
    .insertInto('orders')
    .values({
      id: orderId,
      buyer_id: input.buyerId,
      seller_id: input.sellerId,
      status: 'pending_payment',
      currency: settings.currency,
      subtotal_cents: fees.itemCents,
      shipping_cents: fees.shippingCents,
      buyer_fee_cents: fees.buyerFeeCents,
      total_cents: fees.buyerTotalCents,
      commission_cents: fees.commissionCents,
      seller_fee_cents: fees.sellerFeeCents,
      processor_fee_cents: null,
      seller_net_cents: fees.sellerNetCents,
      platform_revenue_cents: fees.platformRevenueCents,
      fee_snapshot: jsonb(settings),
      address_id: input.addressId ?? null,
      shipping_address: input.shippingAddress ? jsonb(input.shippingAddress) : null,
      source: input.source,
      offer_id: input.offerId ?? null,
      auction_id: input.auctionId ?? null,
      idempotency_key: input.idempotencyKey ?? null,
      fraud_hold: false,
      reserve_expires_at: new Date(now.getTime() + reserveMs),
      created_at: now,
      updated_at: now,
      paid_at: null,
      canceled_at: null,
    })
    .execute()
  for (const line of input.lines) {
    await db
      .insertInto('order_items')
      .values({
        id: id(),
        order_id: orderId,
        listing_id: line.listingId,
        title_snapshot: line.title,
        quantity: line.quantity,
        unit_price_cents: line.unitPriceCents,
      })
      .execute()
  }
  return orderId
}

export async function releaseOrderInventory(db: DbOrTrx, orderId: string): Promise<void> {
  const items = await db.selectFrom('order_items').selectAll().where('order_id', '=', orderId).execute()
  for (const item of items) {
    await db
      .updateTable('inventory')
      .set({ quantity_reserved: sql`GREATEST(quantity_reserved - ${item.quantity}, 0)` })
      .where('listing_id', '=', item.listing_id)
      .execute()
  }
}

export async function commitOrderInventory(db: DbOrTrx, orderId: string): Promise<void> {
  const items = await db.selectFrom('order_items').selectAll().where('order_id', '=', orderId).execute()
  for (const item of items) {
    await db
      .updateTable('inventory')
      .set({
        quantity_on_hand: sql`quantity_on_hand - ${item.quantity}`,
        quantity_reserved: sql`quantity_reserved - ${item.quantity}`,
      })
      .where('listing_id', '=', item.listing_id)
      .execute()
    const inventory = await db
      .selectFrom('inventory')
      .select('quantity_on_hand')
      .where('listing_id', '=', item.listing_id)
      .executeTakeFirst()
    if (inventory && inventory.quantity_on_hand <= 0) {
      await db
        .updateTable('listings')
        .set({ status: 'sold', updated_at: new Date() })
        .where('id', '=', item.listing_id)
        .where('listing_type', '=', 'fixed')
        .where('status', '=', 'active')
        .execute()
    }
  }
}

export async function attachAddress(db: DbOrTrx, actor: Actor, orderId: string, addressId: string): Promise<void> {
  assertActive(actor)
  const order = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirst()
  if (!order || order.buyer_id !== actor.id) throw new AppError('not_found', 'Order not found.', 404)
  if (order.status !== 'pending_payment') throw new AppError('order_locked', 'This order can no longer be edited.', 409)
  const address = await db
    .selectFrom('addresses')
    .selectAll()
    .where('id', '=', addressId)
    .where('user_id', '=', actor.id)
    .executeTakeFirst()
  if (!address) throw new AppError('not_found', 'Address not found.', 404)
  await db
    .updateTable('orders')
    .set({
      address_id: address.id,
      shipping_address: jsonb({
        line1: address.line1,
        line2: address.line2,
        city: address.city,
        region: address.region,
        postalCode: address.postal_code,
        country: address.country,
      }),
      updated_at: new Date(),
    })
    .where('id', '=', order.id)
    .execute()
}

export async function markShipped(
  db: DbOrTrx,
  actor: Actor,
  orderId: string,
  input: { carrier: string; trackingNumber: string },
): Promise<void> {
  assertSeller(actor)
  const order = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirst()
  if (!order || order.seller_id !== actor.id) throw new AppError('not_found', 'Order not found.', 404)
  if (!['paid', 'fulfilling', 'shipped'].includes(order.status)) {
    throw new AppError('not_ready', 'Ship the order only after payment is confirmed.', 409)
  }
  const now = new Date()
  const existing = await db.selectFrom('shipments').select('id').where('order_id', '=', order.id).executeTakeFirst()
  if (existing) {
    await db
      .updateTable('shipments')
      .set({
        carrier: input.carrier,
        tracking_number: input.trackingNumber,
        status: 'shipped',
        shipped_at: now,
      })
      .where('id', '=', existing.id)
      .execute()
  } else {
    await db
      .insertInto('shipments')
      .values({
        id: id(),
        order_id: order.id,
        carrier: input.carrier,
        tracking_number: input.trackingNumber,
        status: 'shipped',
        shipped_at: now,
        delivered_at: null,
        created_at: now,
      })
      .execute()
  }
  await db.updateTable('orders').set({ status: 'shipped', updated_at: now }).where('id', '=', order.id).execute()
  await notify(db, {
    userId: order.buyer_id,
    type: 'shipped',
    title: 'Your order shipped',
    body: `${input.carrier} tracking ${input.trackingNumber}`,
    href: `/orders/${order.id}`,
  })
  await refreshPayout(db, order.id, now)
}

export async function markDelivered(db: DbOrTrx, actor: Actor, orderId: string): Promise<void> {
  assertActive(actor)
  const order = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirst()
  if (!order || (order.buyer_id !== actor.id && order.seller_id !== actor.id)) {
    throw new AppError('not_found', 'Order not found.', 404)
  }
  const now = new Date()
  await db
    .updateTable('shipments')
    .set({ status: 'delivered', delivered_at: now })
    .where('order_id', '=', order.id)
    .execute()
  await db.updateTable('orders').set({ status: 'delivered', updated_at: now }).where('id', '=', order.id).execute()
  await refreshPayout(db, order.id, now)
}

export async function refreshPayout(db: DbOrTrx, orderId: string, now = new Date()): Promise<void> {
  const order = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirst()
  const payout = await db.selectFrom('payouts').selectAll().where('order_id', '=', orderId).executeTakeFirst()
  if (!order || !payout || payout.status !== 'held') return
  const settings = await getSettings(db)
  const dispute = await db
    .selectFrom('disputes')
    .select('id')
    .where('order_id', '=', order.id)
    .where('status', '=', 'open')
    .executeTakeFirst()
  const shipment = await db.selectFrom('shipments').selectAll().where('order_id', '=', order.id).executeTakeFirst()
  let reason = 'awaiting_fulfillment'
  let eligible = false
  if (order.fraud_hold || dispute) reason = 'dispute_or_fraud_hold'
  else if (settings.processorFeePaidBy === 'seller' && order.processor_fee_cents == null) reason = 'awaiting_processor_fee'
  else if (!shipment || (shipment.status !== 'shipped' && shipment.status !== 'delivered') || !shipment.shipped_at) {
    reason = 'awaiting_fulfillment'
  } else {
    const availableAt = new Date(shipment.shipped_at.getTime() + settings.payoutHoldHours * 3600_000)
    if (now.getTime() < availableAt.getTime()) reason = 'hold_period'
    else {
      eligible = true
      reason = ''
      await db
        .updateTable('payouts')
        .set({ status: 'eligible', hold_reason: '', available_at: availableAt, updated_at: now })
        .where('id', '=', payout.id)
        .execute()
    }
  }
  if (!eligible && payout.hold_reason !== reason) {
    await db.updateTable('payouts').set({ hold_reason: reason, updated_at: now }).where('id', '=', payout.id).execute()
  }
}

export async function requestPayouts(db: DbOrTrx, actor: Actor): Promise<{ count: number; amountCents: number; transfer: string }> {
  assertSeller(actor)
  const now = new Date()
  const rows = await db.selectFrom('payouts').selectAll().where('seller_id', '=', actor.id).where('status', '=', 'held').execute()
  for (const row of rows) await refreshPayout(db, row.order_id, now)
  const eligible = await db
    .selectFrom('payouts')
    .selectAll()
    .where('seller_id', '=', actor.id)
    .where('status', '=', 'eligible')
    .execute()
  const amount = eligible.reduce((sum, row) => sum + row.amount_cents, 0)
  const settings = await getSettings(db)
  if (eligible.length === 0 || amount < settings.minPayoutCents) {
    throw new AppError(
      'payout_not_ready',
      `Eligible payouts must reach ${(settings.minPayoutCents / 100).toFixed(2)} before a request.`,
      409,
    )
  }
  for (const row of eligible) {
    await db
      .updateTable('payouts')
      .set({ status: 'requested', requested_at: now, updated_at: now })
      .where('id', '=', row.id)
      .execute()
  }
  return { count: eligible.length, amountCents: amount, transfer: 'awaiting_provider' }
}

export async function addAddress(
  db: DbOrTrx,
  actor: Actor,
  input: { line1: string; line2?: string; city: string; region: string; postalCode: string; country: string; label?: string },
): Promise<string> {
  assertActive(actor)
  const addressId = id()
  const existing = await db.selectFrom('addresses').select('id').where('user_id', '=', actor.id).executeTakeFirst()
  await db
    .insertInto('addresses')
    .values({
      id: addressId,
      user_id: actor.id,
      label: input.label ?? 'Shipping',
      line1: input.line1,
      line2: input.line2 ?? '',
      city: input.city,
      region: input.region,
      postal_code: input.postalCode,
      country: input.country,
      is_default: !existing,
      created_at: new Date(),
    })
    .execute()
  return addressId
}
