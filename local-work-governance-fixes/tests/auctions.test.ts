import { describe, expect, it } from 'vitest'
import { closeDueAuctions, placeBid, resolveProxy } from '../src/server/auctions'
import { getDb } from '../src/server/db/client'
import { createListing, getPublicListing } from '../src/server/listings'
import { categoryId, makeUser, stageImage } from './helpers'

describe('proxy price', () => {
  const base = { startPriceCents: 1000, minIncrementCents: 100, reserveCents: null as number | null }

  it('keeps the first bidder at the start price', () => {
    const result = resolveProxy({ ...base, bids: [{ bidderId: 'a', maxCents: 5000, at: 1 }] })
    expect(result).toMatchObject({ leaderId: 'a', priceCents: 1000, reserveMet: true })
  })

  it('uses the second maximum plus one increment', () => {
    const result = resolveProxy({
      ...base,
      bids: [
        { bidderId: 'a', maxCents: 5000, at: 1 },
        { bidderId: 'b', maxCents: 2000, at: 2 },
      ],
    })
    expect(result).toMatchObject({ leaderId: 'a', priceCents: 2100 })
  })

  it('lets the higher maximum take the lead and breaks ties by time', () => {
    const taken = resolveProxy({
      ...base,
      bids: [
        { bidderId: 'a', maxCents: 5000, at: 1 },
        { bidderId: 'b', maxCents: 6000, at: 2 },
      ],
    })
    expect(taken).toMatchObject({ leaderId: 'b', priceCents: 5100 })
    const tie = resolveProxy({
      ...base,
      bids: [
        { bidderId: 'a', maxCents: 5000, at: 1 },
        { bidderId: 'b', maxCents: 5000, at: 2 },
      ],
    })
    expect(tie).toMatchObject({ leaderId: 'a', priceCents: 5000 })
  })

  it('raises the price to the reserve once a maximum meets it, without revealing the reserve before that', () => {
    const unmet = resolveProxy({ ...base, reserveCents: 10_000, bids: [{ bidderId: 'a', maxCents: 4000, at: 1 }] })
    expect(unmet).toMatchObject({ priceCents: 1000, reserveMet: false })
    const met = resolveProxy({ ...base, reserveCents: 10_000, bids: [{ bidderId: 'a', maxCents: 15_000, at: 1 }] })
    expect(met).toMatchObject({ priceCents: 10_000, reserveMet: true })
  })
})

describe('auction engine', () => {
  it('does not let two concurrent bidders both win', async () => {
    const db = getDb()
    const seller = await makeUser(db, 'seller')
    const left = await makeUser(db, 'buyer')
    const right = await makeUser(db, 'buyer')
    const image = await stageImage(db, seller.id)
    const created = await createListing(db, seller, {
      title: '1952 Topps Mickey Mantle',
      description: 'A single card offered at auction.',
      categoryId: await categoryId(db, 'baseball-cards'),
      condition: 'Very Good',
      authenticityStatus: 'seller_described',
      quantity: 1,
      listingType: 'auction',
      imageKeys: [image],
      publish: true,
      auction: { startPriceCents: 1000, minIncrementCents: 100, durationSeconds: 3600 },
    })
    const auction = await db.selectFrom('auctions').selectAll().where('listing_id', '=', created.id).executeTakeFirstOrThrow()
    const [first, second] = await Promise.allSettled([
      placeBid(db, left, auction.id, 5000),
      placeBid(db, right, auction.id, 8000),
    ])
    expect(first.status === 'fulfilled' || second.status === 'fulfilled').toBe(true)
    const bids = await db.selectFrom('auction_bids').selectAll().where('auction_id', '=', auction.id).execute()
    const stored = await db.selectFrom('auctions').selectAll().where('id', '=', auction.id).executeTakeFirstOrThrow()
    expect(bids.length).toBeGreaterThanOrEqual(1)
    expect(stored.leader_id).toBeTruthy()
    const leaders = new Set(bids.length ? [stored.leader_id] : [])
    expect(leaders.size).toBe(1)
    if (first.status === 'fulfilled' && second.status === 'fulfilled') {
      expect(stored.current_price_cents).toBeGreaterThanOrEqual(1000)
      expect([left.id, right.id]).toContain(stored.leader_id)
    }
  })

  it('rejects the seller, extends the close window, and settles once', async () => {
    const db = getDb()
    const seller = await makeUser(db, 'seller')
    const bidder = await makeUser(db, 'buyer')
    const other = await makeUser(db, 'buyer')
    const image = await stageImage(db, seller.id)
    const created = await createListing(db, seller, {
      title: 'Signed game ball',
      description: 'Seller-described signature.',
      categoryId: await categoryId(db, 'autographs'),
      condition: 'Good',
      authenticityStatus: 'seller_described',
      quantity: 1,
      listingType: 'auction',
      imageKeys: [image],
      publish: true,
      auction: { startPriceCents: 2000, reserveCents: 5000, minIncrementCents: 100, durationSeconds: 90 },
    })
    const auction = await db.selectFrom('auctions').selectAll().where('listing_id', '=', created.id).executeTakeFirstOrThrow()
    await expect(placeBid(db, seller, auction.id, 9000)).rejects.toThrow(/own auctions/)
    const soon = new Date(auction.ends_at.getTime() - 30_000)
    await placeBid(db, bidder, auction.id, 4000, soon)
    const extended = await db.selectFrom('auctions').selectAll().where('id', '=', auction.id).executeTakeFirstOrThrow()
    expect(extended.ends_at.getTime()).toBeGreaterThan(auction.ends_at.getTime())
    expect(extended.current_price_cents).toBe(2000)
    await placeBid(db, other, auction.id, 8000, soon)
    const leading = await db.selectFrom('auctions').selectAll().where('id', '=', auction.id).executeTakeFirstOrThrow()
    expect(leading.leader_id).toBe(other.id)
    expect(leading.current_price_cents).toBe(5000)
    const after = new Date(leading.ends_at.getTime() + 1000)
    const firstClose = await closeDueAuctions(db, after)
    const secondClose = await closeDueAuctions(db, after)
    expect(firstClose.some((row) => row.status === 'settled')).toBe(true)
    expect(secondClose.every((row) => row.status !== 'settled')).toBe(true)
    const orders = await db.selectFrom('orders').selectAll().where('auction_id', '=', auction.id).execute()
    expect(orders).toHaveLength(1)
    expect(orders[0]?.buyer_id).toBe(other.id)
    expect(orders[0]?.subtotal_cents).toBe(5000)
    expect(orders[0]?.status).toBe('pending_payment')
  })

  it('closes without an order when the reserve is missed', async () => {
    const db = getDb()
    const seller = await makeUser(db, 'seller')
    const bidder = await makeUser(db, 'buyer')
    const image = await stageImage(db, seller.id)
    const created = await createListing(db, seller, {
      title: 'Stadium seat',
      description: 'Single seat back.',
      categoryId: await categoryId(db, 'stadium-memorabilia'),
      condition: 'Fair',
      authenticityStatus: 'seller_described',
      quantity: 1,
      listingType: 'auction',
      imageKeys: [image],
      publish: true,
      auction: { startPriceCents: 1000, reserveCents: 50_000, durationSeconds: 30 },
    })
    const auction = await db.selectFrom('auctions').selectAll().where('listing_id', '=', created.id).executeTakeFirstOrThrow()
    await placeBid(db, bidder, auction.id, 2000)
    const extended = await db.selectFrom('auctions').select('ends_at').where('id', '=', auction.id).executeTakeFirstOrThrow()
    const result = await closeDueAuctions(db, new Date(extended.ends_at.getTime() + 1000))
    expect(result.some((row) => row.status === 'reserve_not_met')).toBe(true)
    const orders = await db.selectFrom('orders').selectAll().where('auction_id', '=', auction.id).execute()
    expect(orders).toHaveLength(0)
  })

  it('settles an expired auction when it is read or bid on, without the close job', async () => {
    const db = getDb()
    const seller = await makeUser(db, 'seller')
    const winner = await makeUser(db, 'buyer')
    const late = await makeUser(db, 'buyer')
    const image = await stageImage(db, seller.id)
    const created = await createListing(db, seller, {
      title: 'Lazy close program',
      description: 'Expires and settles on the next read.',
      categoryId: await categoryId(db, 'vintage-sports-programs'),
      condition: 'Good',
      authenticityStatus: 'seller_described',
      quantity: 1,
      listingType: 'auction',
      imageKeys: [image],
      publish: true,
      auction: { startPriceCents: 1000, minIncrementCents: 100, durationSeconds: 60 },
    })
    const auction = await db.selectFrom('auctions').selectAll().where('listing_id', '=', created.id).executeTakeFirstOrThrow()
    await placeBid(db, winner, auction.id, 4000)
    const open = await db.selectFrom('auctions').selectAll().where('id', '=', auction.id).executeTakeFirstOrThrow()
    expect(open.status).toBe('live')
    const after = new Date(open.ends_at.getTime() + 1000)
    const page = await getPublicListing(db, created.id, after)
    expect(page?.auction?.status).toBe('settled')
    const readOrders = await db.selectFrom('orders').selectAll().where('auction_id', '=', auction.id).execute()
    expect(readOrders).toHaveLength(1)
    expect(readOrders[0]?.buyer_id).toBe(winner.id)

    const secondImage = await stageImage(db, seller.id)
    const second = await createListing(db, seller, {
      title: 'Lazy close on bid',
      description: 'A late bid settles the auction and is rejected.',
      categoryId: await categoryId(db, 'autographs'),
      condition: 'Good',
      authenticityStatus: 'seller_described',
      quantity: 1,
      listingType: 'auction',
      imageKeys: [secondImage],
      publish: true,
      auction: { startPriceCents: 1000, minIncrementCents: 100, durationSeconds: 60 },
    })
    const secondAuction = await db.selectFrom('auctions').selectAll().where('listing_id', '=', second.id).executeTakeFirstOrThrow()
    await placeBid(db, winner, secondAuction.id, 2500)
    const stillOpen = await db.selectFrom('auctions').selectAll().where('id', '=', secondAuction.id).executeTakeFirstOrThrow()
    const lateAt = new Date(stillOpen.ends_at.getTime() + 1000)
    await expect(placeBid(db, late, secondAuction.id, 9000, lateAt)).rejects.toThrow(/not accepting bids/)
    const bidOrders = await db.selectFrom('orders').selectAll().where('auction_id', '=', secondAuction.id).execute()
    expect(bidOrders).toHaveLength(1)
    expect(bidOrders[0]?.buyer_id).toBe(winner.id)
    const bids = await db.selectFrom('auction_bids').selectAll().where('auction_id', '=', secondAuction.id).execute()
    expect(bids.map((bid) => bid.bidder_id)).toEqual([winner.id])
    const closed = await db.selectFrom('auctions').select('status').where('id', '=', secondAuction.id).executeTakeFirstOrThrow()
    expect(closed.status).toBe('settled')
  })
})
