import { describe, expect, it } from 'vitest'
import Stripe from 'stripe'
import { setUserStatus } from '../src/server/auth'
import { getDb } from '../src/server/db/client'
import { createListing } from '../src/server/listings'
import { applyProviderEvent, paymentsMode, verifyStripeWebhook } from '../src/server/payments'
import { detectUpload } from '../src/server/storage'
import { startTelemetry } from '../src/server/telemetry'
import { categoryId, makeUser, stageImage } from './helpers'

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

describe('security boundaries', () => {
  it('refuses live Stripe keys and verifies test webhook signatures', () => {
    const saved = {
      key: process.env.STRIPE_SECRET_KEY,
      real: process.env.REAL_MONEY_ENABLED,
      gate: process.env.PAYMENTS_SECURITY_GATE,
      approved: process.env.STRIPE_CONNECT_PLATFORM_APPROVED,
      whsec: process.env.STRIPE_WEBHOOK_SECRET,
    }
    try {
      process.env.STRIPE_SECRET_KEY = 'sk_live_not_real'
      process.env.REAL_MONEY_ENABLED = 'false'
      expect(paymentsMode()).toBe('blocked_live')
      expect(() => verifyStripeWebhook('{}', 'bad')).toThrow(/Live Stripe/)
      process.env.REAL_MONEY_ENABLED = 'true'
      process.env.PAYMENTS_SECURITY_GATE = 'passed'
      process.env.STRIPE_CONNECT_PLATFORM_APPROVED = 'true'
      expect(paymentsMode()).toBe('stripe_live')
      expect(() => verifyStripeWebhook('{}', 't')).toThrow(/Live Stripe/)
      const payload = JSON.stringify({
        id: 'evt_test_signature',
        object: 'event',
        type: 'payment_intent.succeeded',
        data: { object: { id: 'pi_test' } },
      })
      const secret = 'whsec_test_secret'
      const header = Stripe.webhooks.generateTestHeaderString({ payload, secret })
      process.env.STRIPE_SECRET_KEY = 'sk_test_123'
      process.env.STRIPE_WEBHOOK_SECRET = secret
      delete process.env.REAL_MONEY_ENABLED
      const event = verifyStripeWebhook(payload, header)
      expect(event.id).toBe('evt_test_signature')
      expect(() => verifyStripeWebhook(payload, 't=1,v1=deadbeef')).toThrow(/signature/)
    } finally {
      restoreEnv('STRIPE_SECRET_KEY', saved.key)
      restoreEnv('REAL_MONEY_ENABLED', saved.real)
      restoreEnv('PAYMENTS_SECURITY_GATE', saved.gate)
      restoreEnv('STRIPE_CONNECT_PLATFORM_APPROVED', saved.approved)
      restoreEnv('STRIPE_WEBHOOK_SECRET', saved.whsec)
    }
  })

  it('rejects a payment event whose amount does not match the order', async () => {
    const db = getDb()
    const seller = await makeUser(db, 'seller')
    const buyer = await makeUser(db, 'buyer')
    const image = await stageImage(db, seller.id)
    const created = await createListing(db, seller, {
      title: 'Comic',
      description: 'A comic book.',
      categoryId: await categoryId(db, 'comic-books'),
      condition: 'Near Mint',
      authenticityStatus: 'seller_described',
      quantity: 1,
      askingPriceCents: 1500,
      listingType: 'fixed',
      imageKeys: [image],
      publish: true,
    })
    const { checkoutCart, addToCart } = await import('../src/server/market')
    const { addAddress, attachAddress } = await import('../src/server/orders')
    await addToCart(db, buyer, created.id, 1)
    const [orderId] = await checkoutCart(db, buyer, `cart-${crypto.randomUUID()}`)
    const addressId = await addAddress(db, buyer, { line1: '2 Main', city: 'Austin', region: 'TX', postalCode: '78701', country: 'US' })
    await attachAddress(db, buyer, orderId, addressId)
    await expect(
      applyProviderEvent(db, {
        provider: 'local',
        eventId: 'bad-amount',
        type: 'payment.succeeded',
        orderId: orderId,
        amountCents: 1,
        processorFeeCents: 0,
      }),
    ).rejects.toThrow(/does not match/)
    const order = await db.selectFrom('orders').select('status').where('id', '=', orderId).executeTakeFirstOrThrow()
    expect(order.status).toBe('pending_payment')
  })

  it('does not let an admin suspend the owner, and ignores spoofed upload types', async () => {
    const db = getDb()
    const admin = await makeUser(db, 'buyer')
    await db.insertInto('user_roles').values({ user_id: admin.id, role: 'admin', granted_by: null, created_at: new Date() }).execute()
    const owner = await makeUser(db, 'buyer')
    await db.insertInto('user_roles').values({ user_id: owner.id, role: 'owner', granted_by: null, created_at: new Date() }).execute()
    const staff = { ...admin, roles: [...admin.roles, 'admin' as const] }
    await expect(setUserStatus(db, staff, owner.id, 'banned')).rejects.toThrow(/cannot change the owner/)
    expect(detectUpload(Buffer.from('<svg></svg>'), 'image/svg+xml')).toBeNull()
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
    expect(detectUpload(png, 'text/html')?.contentType).toBe('image/png')
    const previous = process.env.OTEL_EXPORTER_OTLP_ENDPOINT
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT
    expect(startTelemetry()).toMatchObject({ enabled: false })
    if (previous) process.env.OTEL_EXPORTER_OTLP_ENDPOINT = previous
  })

  it('is idempotent when the same provider event is delivered twice', async () => {
    const db = getDb()
    const seller = await makeUser(db, 'seller')
    const buyer = await makeUser(db, 'buyer')
    const image = await stageImage(db, seller.id)
    const created = await createListing(db, seller, {
      title: 'Vinyl',
      description: 'A record.',
      categoryId: await categoryId(db, 'vinyl-records'),
      condition: 'Excellent',
      authenticityStatus: 'seller_described',
      quantity: 1,
      askingPriceCents: 2000,
      listingType: 'fixed',
      imageKeys: [image],
      publish: true,
    })
    const { addToCart, checkoutCart } = await import('../src/server/market')
    const { addAddress, attachAddress } = await import('../src/server/orders')
    await addToCart(db, buyer, created.id, 1)
    const [orderId] = await checkoutCart(db, buyer, `idem-${crypto.randomUUID()}`)
    const addressId = await addAddress(db, buyer, { line1: '3 Main', city: 'Austin', region: 'TX', postalCode: '78701', country: 'US' })
    await attachAddress(db, buyer, orderId, addressId)
    const order = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirstOrThrow()
    const event = {
      provider: 'local',
      eventId: `dup:${order.id}`,
      type: 'payment.succeeded' as const,
      orderId: order.id,
      amountCents: order.total_cents,
      processorFeeCents: 0,
    }
    const first = await applyProviderEvent(db, event)
    const second = await applyProviderEvent(db, event)
    expect(first.status).toBe('paid')
    expect(second.duplicate).toBe(true)
    const commissions = await db.selectFrom('commissions').selectAll().where('order_id', '=', order.id).execute()
    expect(commissions).toHaveLength(1)
  })
})
