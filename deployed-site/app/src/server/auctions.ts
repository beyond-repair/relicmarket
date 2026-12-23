import type { DbOrTrx } from './db/client'
import { AppError } from './errors'
import { notify } from './notify'
import { getSettings } from './settings'
import { id } from './util'
import { createPendingOrder } from './orders'
import type { Actor } from './auth'
import { assertActive } from './auth'

export type ProxyBid = { bidderId: string; maxCents: number; at: number }

export function resolveProxy(input: {
  startPriceCents: number
  minIncrementCents: number
  reserveCents: number | null
  bids: ProxyBid[]
}): { leaderId: string | null; priceCents: number; reserveMet: boolean } {
  if (input.minIncrementCents < 1) throw new Error('min increment must be at least 1 cent')
  if (input.bids.length === 0) {
    return { leaderId: null, priceCents: input.startPriceCents, reserveMet: false }
  }
  const sorted = [...input.bids].sort((a, b) => b.maxCents - a.maxCents || a.at - b.at)
  const top = sorted[0]
  const second = sorted.length > 1 ? sorted[1] : undefined
  let price = input.startPriceCents
  if (second != null) {
    price = Math.min(top.maxCents, second.maxCents + input.minIncrementCents)
    price = Math.max(price, input.startPriceCents)
  }
  const reserveMet = input.reserveCents == null || top.maxCents >= input.reserveCents
  if (input.reserveCents != null && top.maxCents >= input.reserveCents && price < input.reserveCents) {
    price = input.reserveCents
  }
  price = Math.min(price, top.maxCents)
  return { leaderId: top.bidderId, priceCents: price, reserveMet }
}

type BidRow = { bidder_id: string; max_cents: number; created_at: Date }

export function bestProxyBids(rows: BidRow[]): ProxyBid[] {
  const map = new Map<string, { maxCents: number; at: number }>()
  const ordered = [...rows].sort((a, b) => a.created_at.getTime() - b.created_at.getTime())
  for (const row of ordered) {
    const prev = map.get(row.bidder_id)
    if (!prev || row.max_cents > prev.maxCents) {
      map.set(row.bidder_id, { maxCents: row.max_cents, at: row.created_at.getTime() })
    }
  }
  return [...map.entries()].map(([bidderId, value]) => ({ bidderId, ...value }))
}

export async function createAuction(
  db: DbOrTrx,
  actor: Actor,
  input: {
    listingId: string
    startPriceCents: number
    reserveCents?: number | null
    minIncrementCents?: number | null
    durationSeconds: number
    startsAt?: Date
  },
): Promise<{ auctionId: string; endsAt: Date }> {
  assertActive(actor)
  if (input.durationSeconds < 1 || input.durationSeconds > 30 * 86400) {
    throw new AppError('invalid_duration', 'Auction duration is out of range.')
  }
  if (!Number.isInteger(input.startPriceCents) || input.startPriceCents < 0) {
    throw new AppError('invalid_price', 'Starting price must be a non-negative integer number of cents.')
  }
  const listing = await db.selectFrom('listings').selectAll().where('id', '=', input.listingId).executeTakeFirst()
  if (!listing || listing.seller_id !== actor.id) throw new AppError('not_found', 'Listing not found.', 404)
  if (listing.listing_type !== 'auction') throw new AppError('not_auction', 'This listing is not an auction.')
  if (listing.quantity !== 1) throw new AppError('auction_quantity', 'Auctions must be for a single item.')
  const existing = await db
    .selectFrom('auctions')
    .select('id')
    .where('listing_id', '=', listing.id)
    .executeTakeFirst()
  if (existing) throw new AppError('auction_exists', 'This listing already has an auction.')
  const settings = await getSettings(db)
  const minIncrement = input.minIncrementCents ?? settings.defaultMinIncrementCents
  if (!Number.isInteger(minIncrement) || minIncrement < 1) {
    throw new AppError('invalid_increment', 'Minimum increment must be at least 1 cent.')
  }
  if (input.reserveCents != null && input.reserveCents < input.startPriceCents) {
    throw new AppError('invalid_reserve', 'Reserve must be at least the starting price.')
  }
  const startsAt = input.startsAt ?? new Date()
  const endsAt = new Date(startsAt.getTime() + input.durationSeconds * 1000)
  const now = new Date()
  const auctionId = id()
  await db
    .insertInto('auctions')
    .values({
      id: auctionId,
      listing_id: listing.id,
      seller_id: actor.id,
      start_price_cents: input.startPriceCents,
      reserve_cents: input.reserveCents ?? null,
      min_increment_cents: minIncrement,
      starts_at: startsAt,
      ends_at: endsAt,
      extension_count: 0,
      status: startsAt.getTime() <= now.getTime() ? 'live' : 'scheduled',
      current_price_cents: input.startPriceCents,
      leader_id: null,
      winning_bid_id: null,
      bid_count: 0,
      order_id: null,
      created_at: now,
      updated_at: now,
    })
    .execute()
  return { auctionId, endsAt }
}

export async function placeBid(
  db: DbOrTrx,
  actor: Actor,
  auctionId: string,
  maxCents: number,
  now = new Date(),
): Promise<{ priceCents: number; leaderId: string; youAreLeading: boolean; endsAt: Date; reserveMet: boolean }> {
  assertActive(actor)
  if (!Number.isInteger(maxCents) || maxCents < 0) {
    throw new AppError('invalid_bid', 'Bid must be a non-negative integer number of cents.')
  }
  return db.transaction().execute(async (trx) => {
    const auction = await trx
      .selectFrom('auctions')
      .selectAll()
      .where('id', '=', auctionId)
      .forUpdate()
      .executeTakeFirst()
    if (!auction) throw new AppError('not_found', 'Auction not found.', 404)
    if (auction.seller_id === actor.id) throw new AppError('forbidden', 'Sellers cannot bid on their own auctions.', 403)
    if (auction.status === 'live' && auction.ends_at.getTime() <= now.getTime()) {
      await settleLockedAuction(trx, auction, now)
      return { closed: true as const }
    }
    if (auction.status !== 'live') {
      throw new AppError('auction_closed', 'This auction is not accepting bids.', 409)
    }
    const existingRows = await trx
      .selectFrom('auction_bids')
      .select(['bidder_id', 'max_cents', 'created_at'])
      .where('auction_id', '=', auction.id)
      .execute()
    const prior = bestProxyBids(existingRows)
    const mine = prior.find((bid) => bid.bidderId === actor.id)
    if (mine && maxCents <= mine.maxCents) {
      throw new AppError('bid_too_low', 'Raise your maximum above your current maximum bid.')
    }
    const minimum =
      prior.length === 0
        ? auction.start_price_cents
        : mine && auction.leader_id === actor.id
          ? mine.maxCents + 1
          : auction.current_price_cents + auction.min_increment_cents
    if (maxCents < minimum) {
      throw new AppError('bid_too_low', `The minimum bid is ${(minimum / 100).toFixed(2)} dollars.`)
    }
    const bidId = id()
    const createdAt = now
    const nextRows: BidRow[] = [
      ...existingRows,
      { bidder_id: actor.id, max_cents: maxCents, created_at: createdAt },
    ]
    const resolved = resolveProxy({
      startPriceCents: auction.start_price_cents,
      minIncrementCents: auction.min_increment_cents,
      reserveCents: auction.reserve_cents,
      bids: bestProxyBids(nextRows),
    })
    if (!resolved.leaderId) throw new AppError('bid_failed', 'Could not resolve the bid.', 500)
    await trx
      .insertInto('auction_bids')
      .values({
        id: bidId,
        auction_id: auction.id,
        bidder_id: actor.id,
        max_cents: maxCents,
        public_amount_cents: resolved.priceCents,
        created_at: createdAt,
      })
      .execute()
    const settings = await getSettings(trx)
    let endsAt = auction.ends_at
    let extensionCount = auction.extension_count
    const remainingMs = auction.ends_at.getTime() - now.getTime()
    if (
      remainingMs <= settings.auctionExtensionWindowSeconds * 1000 &&
      extensionCount < settings.auctionMaxExtensions
    ) {
      endsAt = new Date(auction.ends_at.getTime() + settings.auctionExtensionSeconds * 1000)
      extensionCount += 1
    }
    const previousLeader = auction.leader_id
    await trx
      .updateTable('auctions')
      .set({
        current_price_cents: resolved.priceCents,
        leader_id: resolved.leaderId,
        winning_bid_id: resolved.leaderId === actor.id ? bidId : auction.winning_bid_id,
        bid_count: auction.bid_count + 1,
        ends_at: endsAt,
        extension_count: extensionCount,
        updated_at: now,
      })
      .where('id', '=', auction.id)
      .execute()
    if (previousLeader && previousLeader !== resolved.leaderId) {
      await notify(trx, {
        userId: previousLeader,
        type: 'outbid',
        title: 'You were outbid',
        body: 'Another collector placed a higher bid.',
        href: `/listing/${auction.listing_id}`,
      })
    }
    await notify(trx, {
      userId: auction.seller_id,
      type: 'bid_placed',
      title: 'New bid on your auction',
      body: 'A bidder raised the auction.',
      href: `/listing/${auction.listing_id}`,
    })
    return {
      closed: false as const,
      priceCents: resolved.priceCents,
      leaderId: resolved.leaderId,
      youAreLeading: resolved.leaderId === actor.id,
      endsAt,
      reserveMet: resolved.reserveMet,
    }
  }).then((outcome) => {
    if (outcome.closed) {
      throw new AppError('auction_closed', 'This auction is not accepting bids.', 409)
    }
    return outcome
  })
}

/** Close one live auction whose server end time has passed. No-op when it is still open. */
export async function settleListingAuctionIfDue(
  db: DbOrTrx,
  listingId: string,
  now = new Date(),
): Promise<{ auctionId: string; status: string; orderId?: string } | null> {
  const auction = await db
    .selectFrom('auctions')
    .select(['id', 'status', 'ends_at'])
    .where('listing_id', '=', listingId)
    .executeTakeFirst()
  if (!auction || auction.status !== 'live' || auction.ends_at.getTime() > now.getTime()) return null
  return closeAuction(db, auction.id, now)
}

export async function closeDueAuctions(db: DbOrTrx, now = new Date()): Promise<Array<{ auctionId: string; status: string; orderId?: string }>> {
  await db
    .updateTable('auctions')
    .set({ status: 'live', updated_at: now })
    .where('status', '=', 'scheduled')
    .where('starts_at', '<=', now)
    .execute()
  const due = await db
    .selectFrom('auctions')
    .select('id')
    .where('status', '=', 'live')
    .where('ends_at', '<=', now)
    .execute()
  const results: Array<{ auctionId: string; status: string; orderId?: string }> = []
  for (const row of due) {
    results.push(await closeAuction(db, row.id, now))
  }
  return results
}

async function closeAuction(
  db: DbOrTrx,
  auctionId: string,
  now: Date,
): Promise<{ auctionId: string; status: string; orderId?: string }> {
  return db.transaction().execute(async (trx) => {
    const auction = await trx
      .selectFrom('auctions')
      .selectAll()
      .where('id', '=', auctionId)
      .forUpdate()
      .executeTakeFirst()
    if (!auction || auction.status !== 'live' || auction.ends_at.getTime() > now.getTime()) {
      return { auctionId, status: 'skipped' }
    }
    return settleLockedAuction(trx, auction, now)
  })
}

async function settleLockedAuction(
  trx: DbOrTrx,
  auction: {
    id: string
    listing_id: string
    seller_id: string
    start_price_cents: number
    min_increment_cents: number
    reserve_cents: number | null
  },
  now: Date,
): Promise<{ auctionId: string; status: string; orderId?: string }> {
  const auctionId = auction.id
  const rows = await trx
      .selectFrom('auction_bids')
      .select(['bidder_id', 'max_cents', 'created_at'])
      .where('auction_id', '=', auction.id)
      .execute()
    const resolved = resolveProxy({
      startPriceCents: auction.start_price_cents,
      minIncrementCents: auction.min_increment_cents,
      reserveCents: auction.reserve_cents,
      bids: bestProxyBids(rows),
    })
    if (!resolved.leaderId || !resolved.reserveMet) {
      const status = resolved.leaderId ? 'reserve_not_met' : 'ended'
      await trx
        .updateTable('auctions')
        .set({ status, current_price_cents: resolved.priceCents, updated_at: now })
        .where('id', '=', auction.id)
        .execute()
      await trx
        .updateTable('listings')
        .set({ status: 'ended', updated_at: now })
        .where('id', '=', auction.listing_id)
        .execute()
      await notify(trx, {
        userId: auction.seller_id,
        type: 'auction_ended',
        title: status === 'reserve_not_met' ? 'Reserve was not met' : 'Auction ended without bids',
        body: 'The auction closed without a sale.',
        href: `/listing/${auction.listing_id}`,
      })
      return { auctionId, status }
    }
    const listing = await trx.selectFrom('listings').selectAll().where('id', '=', auction.listing_id).executeTakeFirstOrThrow()
    const orderId = await createPendingOrder(trx, {
      buyerId: resolved.leaderId,
      sellerId: auction.seller_id,
      source: 'auction',
      lines: [
        {
          listingId: listing.id,
          title: listing.title,
          quantity: 1,
          unitPriceCents: resolved.priceCents,
        },
      ],
      shippingCents: listing.shipping_domestic_cents,
      auctionId: auction.id,
      idempotencyKey: `auction:${auction.id}`,
    })
    await trx
      .updateTable('auctions')
      .set({
        status: 'settled',
        current_price_cents: resolved.priceCents,
        leader_id: resolved.leaderId,
        order_id: orderId,
        updated_at: now,
      })
      .where('id', '=', auction.id)
      .execute()
    await trx
      .updateTable('listings')
      .set({ status: 'ended', updated_at: now })
      .where('id', '=', listing.id)
      .execute()
    await notify(trx, {
      userId: resolved.leaderId,
      type: 'auction_won',
      title: 'You won an auction',
      body: 'Complete checkout to pay for the item. The win is not paid until the server confirms payment.',
      href: `/orders/${orderId}`,
    })
    await notify(trx, {
      userId: auction.seller_id,
      type: 'auction_won',
      title: 'Your auction has a winner',
      body: 'The winner still needs to complete payment.',
      href: `/orders/${orderId}`,
    })
  return { auctionId, status: 'settled', orderId }
}
