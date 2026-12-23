import { describe, expect, it } from 'vitest'
import { updateFeeSettings, analytics } from '../src/server/admin'
import { grantAdmin, register } from '../src/server/auth'
import { getDb } from '../src/server/db/client'
import { createListing, searchListings } from '../src/server/listings'
import { acceptCounter, makeOffer, respondOffer, sendMessage } from '../src/server/market'
import { addAddress, markShipped, requestPayouts } from '../src/server/orders'
import { paymentsMode, reconcile, refundOrder, settleLocalPayment } from '../src/server/payments'
import { categoryId, makeUser, stageImage } from './helpers'

describe('sale flow', () => {
  it('lists, messages, accepts an offer, collects commission, and holds the payout', async () => {
    const db = getDb()
    const seller = await makeUser(db, 'seller')
    const buyer = await makeUser(db, 'buyer')
    const ownerReg = await register(db, {
      email: `owner-${crypto.randomUUID().slice(0, 8)}@example.com`,
      password: 'correct-horse-battery',
      displayName: 'Owner',
      accountType: 'buyer',
    })
    await db.insertInto('user_roles').values({
      user_id: ownerReg.actor.id,
      role: 'owner',
      granted_by: null,
      created_at: new Date(),
    }).execute()
    await db.insertInto('user_roles').values({
      user_id: ownerReg.actor.id,
      role: 'admin',
      granted_by: ownerReg.actor.id,
      created_at: new Date(),
    }).execute()
    const owner = { ...ownerReg.actor, roles: [...ownerReg.actor.roles, 'owner' as const, 'admin' as const] }
    await updateFeeSettings(db, owner, {
      commissionBps: 700,
      buyerFeeBps: 0,
      buyerFeeFixedCents: 0,
      sellerFeeBps: 0,
      sellerFeeFixedCents: 0,
      minPayoutCents: 0,
      payoutHoldHours: 0,
      processorFeePaidBy: 'seller',
    })
    const image = await stageImage(db, seller.id)
    const created = await createListing(db, seller, {
      title: 'Vintage Yankees program',
      description: 'A 1956 World Series program in the seller description.',
      categoryId: await categoryId(db, 'vintage-sports-programs'),
      brand: 'Yankees',
      condition: 'Good',
      productionYear: 1956,
      authenticityStatus: 'seller_described',
      quantity: 1,
      askingPriceCents: 10_000,
      minOfferCents: 8000,
      listingType: 'fixed',
      locationText: 'Brooklyn, NY',
      shippingDomesticCents: 500,
      imageKeys: [image],
      publish: true,
      attributes: {},
    })
    const found = await searchListings(db, { q: 'Yankees program', sort: 'newest' })
    expect(found.some((row) => row.id === created.id)).toBe(true)
    const threadId = await sendMessage(db, buyer, { listingId: created.id, body: 'Is the center score sheet present?' })
    const messages = await db.selectFrom('messages').selectAll().where('thread_id', '=', threadId).execute()
    expect(messages).toHaveLength(1)
    const offerId = await makeOffer(db, buyer, { listingId: created.id, amountCents: 9000, message: 'I can do 90.' })
    const accepted = await respondOffer(db, seller, { offerId, decision: 'accept' })
    expect(accepted.orderId).toBeTruthy()
    const addressId = await addAddress(db, buyer, {
      line1: '1 Collector Way',
      city: 'Brooklyn',
      region: 'NY',
      postalCode: '11201',
      country: 'US',
    })
    await db.updateTable('orders').set({ address_id: addressId }).where('id', '=', accepted.orderId!).execute()
    const { attachAddress } = await import('../src/server/orders')
    await attachAddress(db, buyer, accepted.orderId!, addressId)
    expect(paymentsMode()).toBe('local')
    const paid = await settleLocalPayment(db, buyer, accepted.orderId!)
    expect(paid.status).toBe('paid')
    const order = await db.selectFrom('orders').selectAll().where('id', '=', accepted.orderId!).executeTakeFirstOrThrow()
    expect(order.subtotal_cents).toBe(9000)
    expect(order.commission_cents).toBe(630)
    expect(order.shipping_cents).toBe(500)
    expect(order.total_cents).toBe(9500)
    expect(order.processor_fee_cents).toBe(0)
    expect(order.seller_net_cents).toBe(8870)
    const commission = await db.selectFrom('commissions').selectAll().where('order_id', '=', order.id).executeTakeFirstOrThrow()
    expect(commission.amount_cents).toBe(630)
    await markShipped(db, seller, order.id, { carrier: 'USPS', trackingNumber: '9400TEST' })
    const payout = await requestPayouts(db, seller)
    expect(payout.transfer).toBe('awaiting_provider')
    expect(payout.amountCents).toBe(8870)
    const storedPayout = await db.selectFrom('payouts').selectAll().where('order_id', '=', order.id).executeTakeFirstOrThrow()
    expect(storedPayout.status).toBe('requested')
    expect(storedPayout.paid_at).toBeNull()
    const numbers = await analytics(db, owner)
    expect(numbers.gmvCents).toBe(9000)
    expect(numbers.commissionCents).toBe(630)
    expect(await reconcile(db)).toEqual([])
    await refundOrder(db, owner, order.id, 'Item was not as described')
    const refunded = await db.selectFrom('orders').select('status').where('id', '=', order.id).executeTakeFirstOrThrow()
    expect(refunded.status).toBe('refunded')
    const after = await db.selectFrom('payouts').select('status').where('order_id', '=', order.id).executeTakeFirstOrThrow()
    expect(after.status).toBe('canceled')
  })

  it('blocks a buyer and an admin from changing commission', async () => {
    const db = getDb()
    const buyer = await makeUser(db, 'buyer')
    const ownerReg = await register(db, {
      email: `owner2-${crypto.randomUUID().slice(0, 8)}@example.com`,
      password: 'correct-horse-battery',
      displayName: 'Owner Two',
      accountType: 'buyer',
    })
    await db.insertInto('user_roles').values({ user_id: ownerReg.actor.id, role: 'owner', granted_by: null, created_at: new Date() }).execute()
    const owner = { ...ownerReg.actor, roles: [...ownerReg.actor.roles, 'owner' as const] }
    const admin = await makeUser(db, 'buyer')
    await grantAdmin(db, owner, admin.id)
    const adminActor = { ...admin, roles: [...admin.roles, 'admin' as const] }
    const fees = {
      commissionBps: 500,
      buyerFeeBps: 0,
      buyerFeeFixedCents: 0,
      sellerFeeBps: 0,
      sellerFeeFixedCents: 0,
      minPayoutCents: 1000,
      payoutHoldHours: 48,
      processorFeePaidBy: 'seller' as const,
    }
    await expect(updateFeeSettings(db, buyer, fees)).rejects.toThrow(/Owner/)
    await expect(updateFeeSettings(db, adminActor, fees)).rejects.toThrow(/Owner/)
    await updateFeeSettings(db, owner, fees)
    const row = await db.selectFrom('marketplace_settings').select('commission_bps').where('id', '=', 1).executeTakeFirstOrThrow()
    expect(row.commission_bps).toBe(500)
    const audit = await db.selectFrom('admin_audit_logs').selectAll().where('action', '=', 'settings.fees').execute()
    expect(audit.length).toBeGreaterThan(0)
  })

  it('counters an offer and does not let the buyer set the platform fee', async () => {
    const db = getDb()
    const seller = await makeUser(db, 'seller')
    const buyer = await makeUser(db, 'buyer')
    const image = await stageImage(db, seller.id)
    const created = await createListing(db, seller, {
      title: 'License plate',
      description: 'Original plate.',
      categoryId: await categoryId(db, 'vintage-license-plates'),
      condition: 'Good',
      authenticityStatus: 'seller_described',
      quantity: 1,
      askingPriceCents: 4000,
      minOfferCents: 2000,
      listingType: 'fixed',
      imageKeys: [image],
      publish: true,
      attributes: {
        issuing_jurisdiction: 'California',
        plate_number: 'ABC123',
        original_or_reproduction: 'Original',
      },
    })
    const offerId = await makeOffer(db, buyer, { listingId: created.id, amountCents: 2500 })
    await respondOffer(db, seller, { offerId, decision: 'counter', counterAmountCents: 3500 })
    const accepted = await acceptCounter(db, buyer, offerId)
    const order = await db.selectFrom('orders').selectAll().where('id', '=', accepted.orderId).executeTakeFirstOrThrow()
    expect(order.subtotal_cents).toBe(3500)
    expect(order.commission_cents).toBe(245)
  })
})
