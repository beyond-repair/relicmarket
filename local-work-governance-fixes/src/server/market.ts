import type { Actor } from './auth'
import { assertActive, assertStaff } from './auth'
import { audit } from './audit'
import type { DbOrTrx } from './db/client'
import { AppError } from './errors'
import { notify } from './notify'
import { createPendingOrder } from './orders'
import { id } from './util'

export async function addToCart(db: DbOrTrx, actor: Actor, listingId: string, quantity: number): Promise<void> {
  assertActive(actor)
  const listing = await db.selectFrom('listings').selectAll().where('id', '=', listingId).executeTakeFirst()
  if (!listing || listing.status !== 'active' || listing.listing_type !== 'fixed') {
    throw new AppError('unavailable', 'That listing cannot be added to a cart.', 409)
  }
  if (listing.seller_id === actor.id) throw new AppError('forbidden', 'You cannot buy your own listing.', 403)
  let cart = await db.selectFrom('carts').selectAll().where('user_id', '=', actor.id).executeTakeFirst()
  if (!cart) {
    const cartId = id()
    await db.insertInto('carts').values({ id: cartId, user_id: actor.id, updated_at: new Date() }).execute()
    cart = { id: cartId, user_id: actor.id, updated_at: new Date() }
  }
  await db
    .insertInto('cart_items')
    .values({ cart_id: cart.id, listing_id: listingId, quantity })
    .onConflict((oc) => oc.columns(['cart_id', 'listing_id']).doUpdateSet({ quantity }))
    .execute()
}

export async function checkoutCart(db: DbOrTrx, actor: Actor, idempotencyKey: string): Promise<string[]> {
  assertActive(actor)
  const cart = await db.selectFrom('carts').selectAll().where('user_id', '=', actor.id).executeTakeFirst()
  if (!cart) throw new AppError('empty_cart', 'Your cart is empty.', 409)
  const items = await db
    .selectFrom('cart_items')
    .innerJoin('listings', 'listings.id', 'cart_items.listing_id')
    .selectAll('cart_items')
    .select(['listings.seller_id', 'listings.title', 'listings.asking_price_cents', 'listings.shipping_domestic_cents', 'listings.status', 'listings.listing_type'])
    .where('cart_id', '=', cart.id)
    .execute()
  if (items.length === 0) throw new AppError('empty_cart', 'Your cart is empty.', 409)
  const bySeller = new Map<string, typeof items>()
  for (const item of items) {
    if (item.status !== 'active' || item.listing_type !== 'fixed' || item.asking_price_cents == null) {
      throw new AppError('unavailable', 'A cart item is no longer for sale.', 409)
    }
    const group = bySeller.get(item.seller_id) ?? []
    group.push(item)
    bySeller.set(item.seller_id, group)
  }
  const orderIds: string[] = []
  for (const [sellerId, group] of bySeller) {
    const shipping = group.reduce((sum, item) => sum + item.shipping_domestic_cents, 0)
    const orderId = await createPendingOrder(db, {
      buyerId: actor.id,
      sellerId,
      source: 'cart',
      shippingCents: shipping,
      idempotencyKey: `${idempotencyKey}:${sellerId}`,
      lines: group.map((item) => ({
        listingId: item.listing_id,
        title: item.title,
        quantity: item.quantity,
        unitPriceCents: item.asking_price_cents ?? 0,
      })),
    })
    orderIds.push(orderId)
  }
  await db.deleteFrom('cart_items').where('cart_id', '=', cart.id).execute()
  return orderIds
}

export async function makeOffer(
  db: DbOrTrx,
  actor: Actor,
  input: { listingId: string; amountCents: number; message?: string },
): Promise<string> {
  assertActive(actor)
  const listing = await db.selectFrom('listings').selectAll().where('id', '=', input.listingId).executeTakeFirst()
  if (!listing || listing.status !== 'active' || listing.listing_type !== 'fixed') {
    throw new AppError('unavailable', 'Offers are only open on active fixed-price listings.', 409)
  }
  if (listing.seller_id === actor.id) throw new AppError('forbidden', 'You cannot offer on your own listing.', 403)
  if (listing.min_offer_cents == null) throw new AppError('offers_closed', 'The seller is not taking offers.')
  if (input.amountCents < listing.min_offer_cents) {
    throw new AppError('offer_too_low', 'That offer is below the seller minimum.')
  }
  const offerId = id()
  const now = new Date()
  await db
    .insertInto('offers')
    .values({
      id: offerId,
      listing_id: listing.id,
      buyer_id: actor.id,
      seller_id: listing.seller_id,
      amount_cents: input.amountCents,
      message: input.message?.trim() ?? '',
      status: 'pending',
      counter_amount_cents: null,
      created_at: now,
      responded_at: null,
      expires_at: new Date(now.getTime() + 3 * 86400_000),
    })
    .execute()
  await notify(db, {
    userId: listing.seller_id,
    type: 'offer_received',
    title: 'New offer',
    body: listing.title,
    href: `/sell`,
  })
  return offerId
}

export async function respondOffer(
  db: DbOrTrx,
  actor: Actor,
  input: { offerId: string; decision: 'accept' | 'decline' | 'counter'; counterAmountCents?: number },
): Promise<{ orderId?: string }> {
  assertActive(actor)
  const offer = await db.selectFrom('offers').selectAll().where('id', '=', input.offerId).forUpdate().executeTakeFirst()
  if (!offer || offer.seller_id !== actor.id) throw new AppError('not_found', 'Offer not found.', 404)
  if (offer.status !== 'pending') throw new AppError('offer_closed', 'That offer is no longer pending.', 409)
  const now = new Date()
  if (input.decision === 'decline') {
    await db.updateTable('offers').set({ status: 'declined', responded_at: now }).where('id', '=', offer.id).execute()
    await notify(db, { userId: offer.buyer_id, type: 'offer_declined', title: 'Offer declined', body: 'The seller declined your offer.', href: `/listing/${offer.listing_id}` })
    return {}
  }
  if (input.decision === 'counter') {
    if (!input.counterAmountCents || input.counterAmountCents <= offer.amount_cents) {
      throw new AppError('invalid_counter', 'A counter must be higher than the offer.')
    }
    await db
      .updateTable('offers')
      .set({ status: 'countered', counter_amount_cents: input.counterAmountCents, responded_at: now })
      .where('id', '=', offer.id)
      .execute()
    await notify(db, { userId: offer.buyer_id, type: 'offer_countered', title: 'Counter offer', body: 'The seller sent a counter offer.', href: `/listing/${offer.listing_id}` })
    return {}
  }
  const listing = await db.selectFrom('listings').selectAll().where('id', '=', offer.listing_id).executeTakeFirstOrThrow()
  const orderId = await createPendingOrder(db, {
    buyerId: offer.buyer_id,
    sellerId: offer.seller_id,
    source: 'offer',
    shippingCents: listing.shipping_domestic_cents,
    offerId: offer.id,
    idempotencyKey: `offer:${offer.id}`,
    lines: [{ listingId: listing.id, title: listing.title, quantity: 1, unitPriceCents: offer.amount_cents }],
  })
  await db.updateTable('offers').set({ status: 'accepted', responded_at: now }).where('id', '=', offer.id).execute()
  await notify(db, { userId: offer.buyer_id, type: 'offer_accepted', title: 'Offer accepted', body: 'Pay from your order to complete the purchase.', href: `/orders/${orderId}` })
  return { orderId }
}

export async function acceptCounter(db: DbOrTrx, actor: Actor, offerId: string): Promise<{ orderId: string }> {
  assertActive(actor)
  const offer = await db.selectFrom('offers').selectAll().where('id', '=', offerId).forUpdate().executeTakeFirst()
  if (!offer || offer.buyer_id !== actor.id || offer.status !== 'countered' || offer.counter_amount_cents == null) {
    throw new AppError('not_found', 'Counter offer not found.', 404)
  }
  const listing = await db.selectFrom('listings').selectAll().where('id', '=', offer.listing_id).executeTakeFirstOrThrow()
  const orderId = await createPendingOrder(db, {
    buyerId: actor.id,
    sellerId: offer.seller_id,
    source: 'offer',
    shippingCents: listing.shipping_domestic_cents,
    offerId: offer.id,
    idempotencyKey: `offer-counter:${offer.id}`,
    lines: [{ listingId: listing.id, title: listing.title, quantity: 1, unitPriceCents: offer.counter_amount_cents }],
  })
  await db.updateTable('offers').set({ status: 'accepted', responded_at: new Date() }).where('id', '=', offer.id).execute()
  return { orderId }
}

export async function toggleFavorite(db: DbOrTrx, actor: Actor, listingId: string): Promise<{ favorited: boolean }> {
  assertActive(actor)
  const existing = await db
    .selectFrom('favorites')
    .select('listing_id')
    .where('user_id', '=', actor.id)
    .where('listing_id', '=', listingId)
    .executeTakeFirst()
  if (existing) {
    await db.deleteFrom('favorites').where('user_id', '=', actor.id).where('listing_id', '=', listingId).execute()
    await db.updateTable('listings').set((eb) => ({ favorite_count: eb('favorite_count', '-', 1) })).where('id', '=', listingId).execute()
    return { favorited: false }
  }
  await db.insertInto('favorites').values({ user_id: actor.id, listing_id: listingId, created_at: new Date() }).execute()
  await db.updateTable('listings').set((eb) => ({ favorite_count: eb('favorite_count', '+', 1) })).where('id', '=', listingId).execute()
  return { favorited: true }
}

export async function followSeller(db: DbOrTrx, actor: Actor, sellerId: string): Promise<void> {
  assertActive(actor)
  if (actor.id === sellerId) throw new AppError('forbidden', 'You cannot follow yourself.', 403)
  await db
    .insertInto('followed_sellers')
    .values({ user_id: actor.id, seller_id: sellerId, created_at: new Date() })
    .onConflict((oc) => oc.columns(['user_id', 'seller_id']).doNothing())
    .execute()
}

export async function sendMessage(db: DbOrTrx, actor: Actor, input: { listingId: string; body: string }): Promise<string> {
  assertActive(actor)
  const body = input.body.trim()
  if (!body || body.length > 4000) throw new AppError('invalid_message', 'Write a message under 4000 characters.')
  const listing = await db.selectFrom('listings').selectAll().where('id', '=', input.listingId).executeTakeFirst()
  if (!listing) throw new AppError('not_found', 'Listing not found.', 404)
  const buyerId = actor.id === listing.seller_id ? null : actor.id
  if (!buyerId && actor.id !== listing.seller_id) throw new AppError('forbidden', 'You cannot message this listing.', 403)
  if (actor.id === listing.seller_id) throw new AppError('forbidden', 'Open a thread from a buyer message.', 403)
  let thread = await db
    .selectFrom('message_threads')
    .selectAll()
    .where('listing_id', '=', listing.id)
    .where('buyer_id', '=', actor.id)
    .executeTakeFirst()
  const now = new Date()
  if (!thread) {
    const threadId = id()
    await db
      .insertInto('message_threads')
      .values({
        id: threadId,
        listing_id: listing.id,
        buyer_id: actor.id,
        seller_id: listing.seller_id,
        order_id: null,
        created_at: now,
        updated_at: now,
      })
      .execute()
    thread = {
      id: threadId,
      listing_id: listing.id,
      buyer_id: actor.id,
      seller_id: listing.seller_id,
      order_id: null,
      created_at: now,
      updated_at: now,
    }
  }
  const messageId = id()
  await db.insertInto('messages').values({ id: messageId, thread_id: thread.id, sender_id: actor.id, body, created_at: now }).execute()
  await db.updateTable('message_threads').set({ updated_at: now }).where('id', '=', thread.id).execute()
  const recipient = actor.id === thread.buyer_id ? thread.seller_id : thread.buyer_id
  await notify(db, { userId: recipient, type: 'message', title: 'New message', body: body.slice(0, 140), href: `/messages/${thread.id}` })
  return thread.id
}

export async function replyMessage(db: DbOrTrx, actor: Actor, threadId: string, body: string): Promise<void> {
  assertActive(actor)
  const text = body.trim()
  if (!text) throw new AppError('invalid_message', 'Write a message.')
  const thread = await db.selectFrom('message_threads').selectAll().where('id', '=', threadId).executeTakeFirst()
  if (!thread || (thread.buyer_id !== actor.id && thread.seller_id !== actor.id)) {
    throw new AppError('not_found', 'Conversation not found.', 404)
  }
  const now = new Date()
  await db.insertInto('messages').values({ id: id(), thread_id: thread.id, sender_id: actor.id, body: text, created_at: now }).execute()
  await db.updateTable('message_threads').set({ updated_at: now }).where('id', '=', thread.id).execute()
  const recipient = actor.id === thread.buyer_id ? thread.seller_id : thread.buyer_id
  await notify(db, { userId: recipient, type: 'message', title: 'New message', body: text.slice(0, 140), href: `/messages/${thread.id}` })
}

export async function addReview(
  db: DbOrTrx,
  actor: Actor,
  input: { orderId: string; rating: number; body?: string },
): Promise<void> {
  assertActive(actor)
  const order = await db.selectFrom('orders').selectAll().where('id', '=', input.orderId).executeTakeFirst()
  if (!order || order.buyer_id !== actor.id) throw new AppError('not_found', 'Order not found.', 404)
  if (!['shipped', 'delivered', 'paid', 'fulfilling'].includes(order.status)) {
    throw new AppError('not_ready', 'Reviews open after payment.', 409)
  }
  await db
    .insertInto('reviews')
    .values({
      id: id(),
      order_id: order.id,
      reviewer_id: actor.id,
      reviewee_id: order.seller_id,
      direction: 'buyer_on_seller',
      rating: input.rating,
      body: input.body?.trim() ?? '',
      created_at: new Date(),
    })
    .execute()
}

export async function saveCollectionItem(
  db: DbOrTrx,
  actor: Actor,
  input: {
    name: string
    purchasePriceCents?: number | null
    estimatedValueCents?: number | null
    acquiredOn?: string | null
    condition?: string
    notes?: string
    isPublic?: boolean
  },
): Promise<string> {
  assertActive(actor)
  let collection = await db.selectFrom('collections').selectAll().where('user_id', '=', actor.id).executeTakeFirst()
  if (!collection) {
    const collectionId = id()
    await db
      .insertInto('collections')
      .values({ id: collectionId, user_id: actor.id, name: 'My collection', is_public: false, created_at: new Date() })
      .execute()
    collection = { id: collectionId, user_id: actor.id, name: 'My collection', is_public: false, created_at: new Date() }
  }
  const itemId = id()
  await db
    .insertInto('collection_items')
    .values({
      id: itemId,
      collection_id: collection.id,
      name: input.name.trim(),
      photo_key: null,
      purchase_price_cents: input.purchasePriceCents ?? null,
      estimated_value_cents: input.estimatedValueCents ?? null,
      estimate_source: 'user_entered',
      acquired_on: input.acquiredOn ? new Date(input.acquiredOn) : null,
      condition: input.condition ?? '',
      notes: input.notes ?? '',
      is_public: input.isPublic ?? false,
      created_at: new Date(),
    })
    .execute()
  return itemId
}

export async function reportTarget(
  db: DbOrTrx,
  actor: Actor,
  input: { targetType: 'listing' | 'seller' | 'message'; targetId: string; reason: 'counterfeit' | 'stolen' | 'prohibited' | 'fraud' | 'other'; details?: string },
): Promise<void> {
  assertActive(actor)
  await db
    .insertInto('reports')
    .values({
      id: id(),
      reporter_id: actor.id,
      target_type: input.targetType,
      target_id: input.targetId,
      reason: input.reason,
      details: input.details ?? '',
      status: 'open',
      created_at: new Date(),
      resolved_at: null,
      resolved_by: null,
    })
    .execute()
}

export async function openDispute(db: DbOrTrx, actor: Actor, orderId: string, reason: string, details: string): Promise<void> {
  assertActive(actor)
  const order = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirst()
  if (!order || (order.buyer_id !== actor.id && order.seller_id !== actor.id)) {
    throw new AppError('not_found', 'Order not found.', 404)
  }
  if (!order.paid_at) throw new AppError('not_ready', 'Disputes open after payment.', 409)
  await db
    .insertInto('disputes')
    .values({
      id: id(),
      order_id: order.id,
      opened_by: actor.id,
      reason,
      details,
      status: 'open',
      resolution: null,
      resolved_by: null,
      created_at: new Date(),
      resolved_at: null,
    })
    .execute()
  await db.updateTable('orders').set({ status: 'disputed', updated_at: new Date() }).where('id', '=', order.id).execute()
  await db
    .updateTable('payouts')
    .set({ status: 'held', hold_reason: 'dispute', updated_at: new Date() })
    .where('order_id', '=', order.id)
    .where('status', 'in', ['held', 'eligible', 'requested'])
    .execute()
  const other = actor.id === order.buyer_id ? order.seller_id : order.buyer_id
  await notify(db, { userId: other, type: 'dispute', title: 'A dispute was opened', body: reason, href: `/orders/${order.id}` })
}

export async function resolveDispute(
  db: DbOrTrx,
  actor: Actor,
  disputeId: string,
  resolution: 'release_seller' | 'closed',
): Promise<void> {
  assertStaff(actor)
  const dispute = await db.selectFrom('disputes').selectAll().where('id', '=', disputeId).executeTakeFirst()
  if (!dispute || dispute.status !== 'open') throw new AppError('not_found', 'Dispute not found.', 404)
  const now = new Date()
  await db
    .updateTable('disputes')
    .set({ status: 'resolved', resolution, resolved_by: actor.id, resolved_at: now })
    .where('id', '=', dispute.id)
    .execute()
  if (resolution === 'release_seller') {
    await db.updateTable('orders').set({ status: 'paid', fraud_hold: false, updated_at: now }).where('id', '=', dispute.order_id).execute()
  }
  await audit(db, actor.id, 'dispute.resolve', 'dispute', dispute.id, { resolution })
}

export async function resolveReport(db: DbOrTrx, actor: Actor, reportId: string, status: 'dismissed' | 'actioned'): Promise<void> {
  assertStaff(actor)
  await db
    .updateTable('reports')
    .set({ status, resolved_at: new Date(), resolved_by: actor.id })
    .where('id', '=', reportId)
    .execute()
  await audit(db, actor.id, 'report.resolve', 'report', reportId, { status })
}
