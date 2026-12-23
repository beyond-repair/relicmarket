import Stripe from 'stripe'
import { beforeEach, describe, expect, it } from 'vitest'
import { register } from '../src/server/auth'
import type { Actor } from '../src/server/auth'
import { getDb } from '../src/server/db/client'
import { createListing } from '../src/server/listings'
import { respondOffer, makeOffer } from '../src/server/market'
import { addAddress, attachAddress, markShipped, requestPayouts } from '../src/server/orders'
import { paymentsMode, verifyStripeWebhook } from '../src/server/payments'
import {
  createStripeCheckout,
  handleStripeEvent,
  processPayouts,
  refreshConnectStatus,
  refundStripeOrder,
  startConnectOnboarding,
} from '../src/server/stripe-commerce'
import type { StripeGateway } from '../src/server/stripe-gateway'
import { categoryId, makeUser, stageImage } from './helpers'

type Call = { name: string; args: unknown[] }

function mockGateway() {
  const calls: Call[] = []
  const sessions = new Map<string, Record<string, unknown>>()
  const state = {
    fee: 335 as number | null,
    transferId: 'tr_test_1' as string | null,
    destination: 'acct_seller1',
    account: { charges_enabled: true, payouts_enabled: true, details_submitted: true },
    refundStatus: 'succeeded',
    chargeAmount: 0,
    chargeRefunded: 0,
    sessionCounter: 0,
  }
  const gateway: StripeGateway = {
    async createCheckoutSession(params, idempotencyKey) {
      calls.push({ name: 'createCheckoutSession', args: [params, idempotencyKey] })
      state.sessionCounter += 1
      const id = `cs_test_${state.sessionCounter}`
      const session = { id, status: 'open', url: `https://checkout.stripe.com/c/pay/${id}`, params }
      sessions.set(id, session)
      return session as never
    },
    async retrieveCheckoutSession(id) {
      calls.push({ name: 'retrieveCheckoutSession', args: [id] })
      return sessions.get(id) as never
    },
    async expireCheckoutSession(id) {
      return { id, status: 'expired' } as never
    },
    async retrievePaymentIntent(id) {
      calls.push({ name: 'retrievePaymentIntent', args: [id] })
      return {
        id,
        amount: state.chargeAmount,
        amount_received: state.chargeAmount,
        metadata: {},
        transfer_data: { destination: state.destination },
        latest_charge: {
          id: 'ch_test_1',
          transfer: state.transferId,
          balance_transaction: state.fee == null ? null : { id: 'txn_1', fee: state.fee },
        },
      } as never
    },
    async retrieveCharge(id) {
      calls.push({ name: 'retrieveCharge', args: [id] })
      return {
        id,
        amount: state.chargeAmount,
        amount_refunded: state.chargeRefunded,
        payment_intent: 'pi_test_1',
        transfer: state.transferId,
        balance_transaction: state.fee == null ? null : { id: 'txn_1', fee: state.fee },
        metadata: {},
      } as never
    },
    async createRefund(params, idempotencyKey) {
      calls.push({ name: 'createRefund', args: [params, idempotencyKey] })
      return { id: 're_test_1', status: state.refundStatus } as never
    },
    async createAccount(params, idempotencyKey) {
      calls.push({ name: 'createAccount', args: [params, idempotencyKey] })
      return { id: 'acct_seller1' } as never
    },
    async retrieveAccount(id) {
      calls.push({ name: 'retrieveAccount', args: [id] })
      return { id, ...state.account } as never
    },
    async createAccountLink(params) {
      calls.push({ name: 'createAccountLink', args: [params] })
      return { url: 'https://connect.stripe.com/setup/e/acct_seller1/xyz' } as never
    },
    async createTransfer(params, idempotencyKey) {
      calls.push({ name: 'createTransfer', args: [params, idempotencyKey] })
      return { id: 'tr_separate_1' } as never
    },
    async createTransferReversal(transferId, params, idempotencyKey) {
      calls.push({ name: 'createTransferReversal', args: [transferId, params, idempotencyKey] })
      return { id: 'trr_1' } as never
    },
  }
  return { gateway, calls, state, sessions }
}

async function makeOwner(): Promise<Actor> {
  const db = getDb()
  const reg = await register(db, {
    email: `owner-${crypto.randomUUID().slice(0, 8)}@example.com`,
    password: 'correct-horse-battery',
    displayName: 'Owner',
    accountType: 'buyer',
  })
  await db.insertInto('user_roles').values({ user_id: reg.actor.id, role: 'owner', granted_by: null, created_at: new Date() }).execute()
  return { ...reg.actor, roles: [...reg.actor.roles, 'owner' as const] }
}

async function pendingOrder(opts: { onboarded?: boolean } = {}) {
  const db = getDb()
  const seller = await makeUser(db, 'seller')
  const buyer = await makeUser(db, 'buyer')
  if (opts.onboarded !== false) {
    await db
      .updateTable('seller_profiles')
      .set({ stripe_account_id: 'acct_seller1', stripe_charges_enabled: true, stripe_payouts_enabled: true })
      .where('user_id', '=', seller.id)
      .execute()
  }
  const image = await stageImage(db, seller.id)
  const listing = await createListing(db, seller, {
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
  const offerId = await makeOffer(db, buyer, { listingId: listing.id, amountCents: 9000, message: 'Offer' })
  const accepted = await respondOffer(db, seller, { offerId, decision: 'accept' })
  const orderId = accepted.orderId!
  const addressId = await addAddress(db, buyer, {
    line1: '1 Collector Way',
    city: 'Brooklyn',
    region: 'NY',
    postalCode: '11201',
    country: 'US',
  })
  await attachAddress(db, buyer, orderId, addressId)
  const order = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirstOrThrow()
  return { db, seller, buyer, orderId, order }
}

function event(type: string, object: Record<string, unknown>, id = `evt_${crypto.randomUUID().slice(0, 8)}`): Stripe.Event {
  return { id, type, livemode: false, data: { object } } as unknown as Stripe.Event
}

const savedEnv = { ...process.env }

beforeEach(async () => {
  // webhook_events has no user foreign key, so the shared reset does not clear it.
  await getDb().deleteFrom('webhook_events').execute()
  process.env.STRIPE_SECRET_KEY = 'sk_test_mock_key_for_unit_tests'
  delete process.env.STRIPE_WEBHOOK_SECRET
  void savedEnv
})

describe('payment mode safety', () => {
  it('refuses live keys and never reports stripe_test for them', () => {
    expect(paymentsMode({ STRIPE_SECRET_KEY: 'sk_live_x' })).toBe('blocked_live')
    expect(paymentsMode({ STRIPE_SECRET_KEY: 'rk_live_x' })).toBe('blocked_live')
    expect(
      paymentsMode({
        STRIPE_SECRET_KEY: 'sk_live_x',
        REAL_MONEY_ENABLED: 'true',
        PAYMENTS_SECURITY_GATE: 'passed',
        STRIPE_CONNECT_PLATFORM_APPROVED: 'true',
      }),
    ).toBe('stripe_live')
  })

  it('refuses to start checkout when a live key is configured', async () => {
    const { db, buyer, orderId } = await pendingOrder()
    const { gateway, calls } = mockGateway()
    process.env.STRIPE_SECRET_KEY = 'sk_live_mock'
    await expect(createStripeCheckout(db, buyer, orderId, 'https://example.test', gateway)).rejects.toMatchObject({
      code: 'live_payments_blocked',
    })
    expect(calls).toHaveLength(0)
  })

  it('verifies webhook signatures with STRIPE_WEBHOOK_SECRET', () => {
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_unit_test_secret'
    const stripe = new Stripe('sk_test_mock_key_for_unit_tests')
    const payload = JSON.stringify({ id: 'evt_sig', type: 'checkout.session.completed', livemode: false, data: { object: {} } })
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_unit_test_secret' })
    expect(verifyStripeWebhook(payload, header).id).toBe('evt_sig')
    expect(() => verifyStripeWebhook(payload + ' ', header)).toThrow()
    expect(() => verifyStripeWebhook(payload, null)).toThrow()
  })
})

describe('stripe test-mode checkout', () => {
  it('creates a destination-charge Checkout Session with the house share as the application fee', async () => {
    const { db, buyer, orderId, order } = await pendingOrder()
    const { gateway, calls } = mockGateway()
    const result = await createStripeCheckout(db, buyer, orderId, 'https://relicmarket.example', gateway)
    expect(result.url).toContain('checkout.stripe.com')
    const params = calls.find((c) => c.name === 'createCheckoutSession')!.args[0] as Stripe.Checkout.SessionCreateParams
    expect(params.mode).toBe('payment')
    expect(params.payment_intent_data?.transfer_data?.destination).toBe('acct_seller1')
    // $90 item at 7% = $6.30 commission; shipping $5 is not commissioned.
    expect(order.total_cents).toBe(9500)
    expect(params.payment_intent_data?.application_fee_amount).toBe(630)
    expect(params.metadata?.orderId).toBe(orderId)
    expect(params.payment_intent_data?.metadata?.orderId).toBe(orderId)
    const sum = (params.line_items ?? []).reduce(
      (s, li) => s + (li.price_data?.unit_amount ?? 0) * (li.quantity ?? 1),
      0,
    )
    expect(sum).toBe(9500)
    const stored = await db.selectFrom('orders').select('stripe_checkout_session_id').where('id', '=', orderId).executeTakeFirstOrThrow()
    expect(stored.stripe_checkout_session_id).toBe(result.sessionId)
  })

  it('reuses an open Checkout Session instead of creating a second one', async () => {
    const { db, buyer, orderId } = await pendingOrder()
    const { gateway, calls } = mockGateway()
    const first = await createStripeCheckout(db, buyer, orderId, 'https://relicmarket.example', gateway)
    const second = await createStripeCheckout(db, buyer, orderId, 'https://relicmarket.example', gateway)
    expect(second.sessionId).toBe(first.sessionId)
    expect(second.reused).toBe(true)
    expect(calls.filter((c) => c.name === 'createCheckoutSession')).toHaveLength(1)
  })

  it('refuses checkout when the seller has not finished Connect onboarding', async () => {
    const { db, buyer, orderId } = await pendingOrder({ onboarded: false })
    const { gateway } = mockGateway()
    await expect(createStripeCheckout(db, buyer, orderId, 'https://relicmarket.example', gateway)).rejects.toMatchObject({
      code: 'seller_not_onboarded',
    })
  })

  it('refuses checkout by someone who is not the buyer', async () => {
    const { db, seller, orderId } = await pendingOrder()
    const { gateway } = mockGateway()
    await expect(createStripeCheckout(db, seller, orderId, 'https://relicmarket.example', gateway)).rejects.toMatchObject({
      code: 'not_found',
    })
  })
})

describe('stripe webhook events', () => {
  it('marks the order paid on checkout.session.completed, records the real processor fee, and is idempotent', async () => {
    const { db, buyer, orderId, order } = await pendingOrder()
    const { gateway, state } = mockGateway()
    state.chargeAmount = order.total_cents
    await createStripeCheckout(db, buyer, orderId, 'https://relicmarket.example', gateway)
    const evt = event('checkout.session.completed', {
      mode: 'payment',
      payment_status: 'paid',
      payment_intent: 'pi_test_1',
      amount_total: order.total_cents,
      metadata: { orderId },
    })
    const first = await handleStripeEvent(db, evt, gateway)
    expect(first.status).toBe('paid')
    const again = await handleStripeEvent(db, evt, gateway)
    expect(again.status).toBe('duplicate')

    const paid = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirstOrThrow()
    expect(paid.status).toBe('paid')
    expect(paid.processor_fee_cents).toBe(335)
    expect(paid.seller_net_cents).toBe(9500 - 630 - 335)
    const payment = await db.selectFrom('payments').selectAll().where('order_id', '=', orderId).executeTakeFirstOrThrow()
    expect(payment.provider).toBe('stripe')
    expect(payment.provider_payment_intent_id).toBe('pi_test_1')
    expect(payment.destination_account_id).toBe('acct_seller1')
    expect(payment.destination_transfer_id).toBe('tr_test_1')
    const payout = await db.selectFrom('payouts').selectAll().where('order_id', '=', orderId).executeTakeFirstOrThrow()
    expect(payout.settlement_method).toBe('destination_charge')
    expect(payout.status).toBe('held')
    expect(await db.selectFrom('payments').selectAll().where('order_id', '=', orderId).execute()).toHaveLength(1)
    expect(await db.selectFrom('commissions').selectAll().where('order_id', '=', orderId).execute()).toHaveLength(1)
  })

  it('rejects an amount that does not match the order total', async () => {
    const { db, orderId, order } = await pendingOrder()
    const { gateway, state } = mockGateway()
    state.chargeAmount = order.total_cents
    await expect(
      handleStripeEvent(
        db,
        event('checkout.session.completed', {
          mode: 'payment',
          payment_status: 'paid',
          payment_intent: 'pi_test_1',
          amount_total: order.total_cents - 100,
          metadata: { orderId },
        }),
        gateway,
      ),
    ).rejects.toMatchObject({ code: 'amount_mismatch' })
    const row = await db.selectFrom('orders').select('status').where('id', '=', orderId).executeTakeFirstOrThrow()
    expect(row.status).toBe('pending_payment')
  })

  it('fills in the processor fee from a later payment_intent.succeeded without double counting', async () => {
    const { db, orderId, order } = await pendingOrder()
    const { gateway, state } = mockGateway()
    state.chargeAmount = order.total_cents
    state.fee = null
    await handleStripeEvent(
      db,
      event('checkout.session.completed', {
        mode: 'payment',
        payment_status: 'paid',
        payment_intent: 'pi_test_1',
        amount_total: order.total_cents,
        metadata: { orderId },
      }),
      gateway,
    )
    let row = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirstOrThrow()
    expect(row.processor_fee_cents).toBeNull()
    state.fee = 335
    const later = await handleStripeEvent(
      db,
      event('payment_intent.succeeded', { id: 'pi_test_1', amount: order.total_cents, metadata: { orderId } }),
      gateway,
    )
    expect(later.status).toBe('already_paid')
    row = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirstOrThrow()
    expect(row.processor_fee_cents).toBe(335)
    expect(row.seller_net_cents).toBe(9500 - 630 - 335)
  })

  it('does not mark an unpaid checkout session as paid', async () => {
    const { db, orderId } = await pendingOrder()
    const { gateway } = mockGateway()
    const out = await handleStripeEvent(
      db,
      event('checkout.session.completed', { mode: 'payment', payment_status: 'unpaid', metadata: { orderId } }),
      gateway,
    )
    expect(out.status).toBe('awaiting_payment')
  })

  it('refuses live-mode events', async () => {
    const { db } = await pendingOrder()
    const { gateway } = mockGateway()
    const live = { ...event('payment_intent.succeeded', { id: 'pi_live' }), livemode: true } as Stripe.Event
    await expect(handleStripeEvent(db, live, gateway)).rejects.toMatchObject({ code: 'live_payments_blocked' })
  })

  it('refunds a payment that arrives after the order was canceled', async () => {
    const { db, orderId, order } = await pendingOrder()
    const { gateway, state, calls } = mockGateway()
    state.chargeAmount = order.total_cents
    await db.updateTable('orders').set({ status: 'canceled' }).where('id', '=', orderId).execute()
    const out = await handleStripeEvent(
      db,
      event('payment_intent.succeeded', { id: 'pi_test_1', amount: order.total_cents, metadata: { orderId } }),
      gateway,
    )
    expect(out.status).toBe('refunded_canceled_order')
    expect(calls.filter((c) => c.name === 'createRefund')).toHaveLength(1)
    const row = await db.selectFrom('orders').select('status').where('id', '=', orderId).executeTakeFirstOrThrow()
    expect(row.status).toBe('canceled')
  })
})

async function paidOrder() {
  const ctx = await pendingOrder()
  const { gateway, state, calls } = mockGateway()
  state.chargeAmount = ctx.order.total_cents
  await handleStripeEvent(
    ctx.db,
    event('checkout.session.completed', {
      mode: 'payment',
      payment_status: 'paid',
      payment_intent: 'pi_test_1',
      amount_total: ctx.order.total_cents,
      metadata: { orderId: ctx.orderId },
    }),
    gateway,
  )
  return { ...ctx, gateway, state, calls }
}

describe('stripe refunds', () => {
  it('refunds a Stripe payment with transfer reversal, once', async () => {
    const { db, orderId, gateway, calls } = await paidOrder()
    const owner = await makeOwner()
    const result = await refundStripeOrder(db, owner, orderId, 'Item not as described', gateway)
    expect(result.status).toBe('refunded')
    const refundCall = calls.find((c) => c.name === 'createRefund')!.args[0] as Stripe.RefundCreateParams
    expect(refundCall.payment_intent).toBe('pi_test_1')
    expect(refundCall.reverse_transfer).toBe(true)
    expect(refundCall.refund_application_fee).toBe(true)
    const again = await refundStripeOrder(db, owner, orderId, 'Item not as described', gateway)
    expect(again.status).toBe('already_refunded')
    expect(calls.filter((c) => c.name === 'createRefund')).toHaveLength(1)
    const order = await db.selectFrom('orders').select('status').where('id', '=', orderId).executeTakeFirstOrThrow()
    expect(order.status).toBe('refunded')
    const payout = await db.selectFrom('payouts').select('status').where('order_id', '=', orderId).executeTakeFirstOrThrow()
    expect(payout.status).toBe('canceled')
  })

  it('records a refund made in Stripe when charge.refunded arrives', async () => {
    const { db, orderId, gateway, state } = await paidOrder()
    state.chargeRefunded = state.chargeAmount
    const out = await handleStripeEvent(db, event('charge.refunded', { id: 'ch_test_1', payment_intent: 'pi_test_1', amount: state.chargeAmount, amount_refunded: state.chargeAmount, metadata: { orderId } }), gateway)
    expect(out.status).toBe('refunded')
    const order = await db.selectFrom('orders').select('status').where('id', '=', orderId).executeTakeFirstOrThrow()
    expect(order.status).toBe('refunded')
  })

  it('does not treat a partial refund as a full refund', async () => {
    const { db, orderId, gateway, state } = await paidOrder()
    const out = await handleStripeEvent(db, event('charge.refunded', { id: 'ch_test_1', payment_intent: 'pi_test_1', amount: state.chargeAmount, amount_refunded: 100, metadata: { orderId } }), gateway)
    expect(out.status).toBe('partial_refund_ignored')
    const order = await db.selectFrom('orders').select('status').where('id', '=', orderId).executeTakeFirstOrThrow()
    expect(order.status).toBe('paid')
  })

  it('refuses refunds from non-staff', async () => {
    const { db, orderId, buyer, gateway } = await paidOrder()
    await expect(refundStripeOrder(db, buyer, orderId, 'nope nope', gateway)).rejects.toMatchObject({ code: 'forbidden' })
  })
})

describe('payouts with destination charges', () => {
  it('releases the hold after shipment and settles the payout without a second transfer', async () => {
    const { db, seller, orderId, gateway, calls } = await paidOrder()
    await db.updateTable('marketplace_settings').set({ payout_hold_hours: 0, min_payout_cents: 0 }).where('id', '=', 1).execute()
    let payout = await db.selectFrom('payouts').selectAll().where('order_id', '=', orderId).executeTakeFirstOrThrow()
    expect(payout.hold_reason).toBe('awaiting_fulfillment')
    await markShipped(db, seller, orderId, { carrier: 'USPS', trackingNumber: '9400' })
    payout = await db.selectFrom('payouts').selectAll().where('order_id', '=', orderId).executeTakeFirstOrThrow()
    expect(payout.status).toBe('eligible')
    const requested = await requestPayouts(db, seller)
    expect(requested.count).toBe(1)
    const run = await processPayouts(db, gateway)
    expect(run.settledDestination).toBe(1)
    expect(calls.filter((c) => c.name === 'createTransfer')).toHaveLength(0)
    payout = await db.selectFrom('payouts').selectAll().where('order_id', '=', orderId).executeTakeFirstOrThrow()
    expect(payout.status).toBe('paid')
    expect(payout.provider_transfer_id).toBe('tr_test_1')
    const second = await processPayouts(db, gateway)
    expect(second.settledDestination).toBe(0)
    expect(calls.filter((c) => c.name === 'createTransfer')).toHaveLength(0)
  })

  it('does not release a payout while the processor fee is unknown, then releases it once recorded', async () => {
    const ctx = await pendingOrder()
    const { gateway, state } = mockGateway()
    state.chargeAmount = ctx.order.total_cents
    state.fee = null
    await handleStripeEvent(
      ctx.db,
      event('payment_intent.succeeded', { id: 'pi_test_1', amount: ctx.order.total_cents, metadata: { orderId: ctx.orderId } }),
      gateway,
    )
    await ctx.db.updateTable('marketplace_settings').set({ payout_hold_hours: 0 }).where('id', '=', 1).execute()
    await markShipped(ctx.db, ctx.seller, ctx.orderId, { carrier: 'USPS', trackingNumber: '9400' })
    let payout = await ctx.db.selectFrom('payouts').selectAll().where('order_id', '=', ctx.orderId).executeTakeFirstOrThrow()
    expect(payout.status).toBe('held')
    expect(payout.hold_reason).toBe('awaiting_processor_fee')
    await handleStripeEvent(
      ctx.db,
      event('checkout.session.completed', {
        mode: 'payment',
        payment_status: 'paid',
        payment_intent: 'pi_test_1',
        amount_total: ctx.order.total_cents,
        metadata: { orderId: ctx.orderId },
      }),
      (state.fee = 335, gateway),
    )
    payout = await ctx.db.selectFrom('payouts').selectAll().where('order_id', '=', ctx.orderId).executeTakeFirstOrThrow()
    expect(payout.status).toBe('eligible')
  })

  it('marks a refunded destination-charge payout reversed', async () => {
    const { db, orderId, gateway } = await paidOrder()
    const owner = await makeOwner()
    await refundStripeOrder(db, owner, orderId, 'Item not as described', gateway)
    const run = await processPayouts(db, gateway)
    expect(run.reversed).toBe(1)
    const payout = await db.selectFrom('payouts').select('status').where('order_id', '=', orderId).executeTakeFirstOrThrow()
    expect(payout.status).toBe('reversed')
  })

  it('transfers a requested separate-transfer payout once, with an idempotency key', async () => {
    const { db, orderId, gateway, calls } = await paidOrder()
    await db
      .updateTable('payouts')
      .set({ settlement_method: 'separate_transfer', status: 'requested', provider_transfer_id: null })
      .where('order_id', '=', orderId)
      .execute()
    await db.updateTable('payments').set({ provider_charge_id: 'ch_test_1' }).where('order_id', '=', orderId).execute()
    const run = await processPayouts(db, gateway)
    expect(run.transferred).toBe(1)
    const transfer = calls.find((c) => c.name === 'createTransfer')!
    expect((transfer.args[0] as Stripe.TransferCreateParams).destination).toBe('acct_seller1')
    expect((transfer.args[0] as Stripe.TransferCreateParams).source_transaction).toBe('ch_test_1')
    expect(String(transfer.args[1])).toMatch(/^payout:/)
    await processPayouts(db, gateway)
    expect(calls.filter((c) => c.name === 'createTransfer')).toHaveLength(1)
  })
})

describe('connect onboarding', () => {
  it('creates an Express account once, links onboarding, stores the id, and refreshes status', async () => {
    const db = getDb()
    const seller = await makeUser(db, 'seller')
    const { gateway, calls, state } = mockGateway()
    state.account = { charges_enabled: false, payouts_enabled: false, details_submitted: false }
    const start = await startConnectOnboarding(db, seller, 'https://relicmarket.example', gateway)
    expect(start.accountId).toBe('acct_seller1')
    expect(start.url).toContain('connect.stripe.com')
    const created = calls.find((c) => c.name === 'createAccount')!.args[0] as Stripe.AccountCreateParams
    expect(created.type).toBe('express')
    let profile = await db.selectFrom('seller_profiles').selectAll().where('user_id', '=', seller.id).executeTakeFirstOrThrow()
    expect(profile.stripe_account_id).toBe('acct_seller1')
    expect(profile.stripe_charges_enabled).toBe(false)

    await startConnectOnboarding(db, seller, 'https://relicmarket.example', gateway)
    expect(calls.filter((c) => c.name === 'createAccount')).toHaveLength(1)

    state.account = { charges_enabled: true, payouts_enabled: true, details_submitted: true }
    const refreshed = await refreshConnectStatus(db, seller, gateway)
    expect(refreshed.chargesEnabled).toBe(true)
    profile = await db.selectFrom('seller_profiles').selectAll().where('user_id', '=', seller.id).executeTakeFirstOrThrow()
    expect(profile.stripe_details_submitted).toBe(true)
  })

  it('updates seller status from account.updated', async () => {
    const db = getDb()
    const seller = await makeUser(db, 'seller')
    await db.updateTable('seller_profiles').set({ stripe_account_id: 'acct_hook' }).where('user_id', '=', seller.id).execute()
    const { gateway } = mockGateway()
    const out = await handleStripeEvent(
      db,
      event('account.updated', { id: 'acct_hook', charges_enabled: true, payouts_enabled: false, details_submitted: true }),
      gateway,
    )
    expect(out.status).toBe('updated')
    const profile = await db.selectFrom('seller_profiles').selectAll().where('user_id', '=', seller.id).executeTakeFirstOrThrow()
    expect(profile.stripe_charges_enabled).toBe(true)
    expect(profile.stripe_payouts_enabled).toBe(false)
  })

  it('refuses onboarding for buyers', async () => {
    const db = getDb()
    const buyer = await makeUser(db, 'buyer')
    const { gateway } = mockGateway()
    await expect(startConnectOnboarding(db, buyer, 'https://relicmarket.example', gateway)).rejects.toMatchObject({ code: 'forbidden' })
  })
})
