import type Stripe from 'stripe'
import type { Actor } from './auth'
import { assertActive, assertSeller, assertStaff } from './auth'
import { audit } from './audit'
import type { Db, DbOrTrx } from './db/client'
import { AppError } from './errors'
import { notify } from './notify'
import { refreshPayout } from './orders'
import { applyProviderEvent, buildStripeDestinationCharge, paymentsMode, recordProcessorFee } from './payments'
import { appOrigin, assertStripeTestMode, getStripeGateway, idOf } from './stripe-gateway'
import type { StripeGateway } from './stripe-gateway'

/**
 * Stripe TEST MODE payments, Connect onboarding, payouts and refunds.
 *
 * Charge model: destination charges. The Checkout Session sets
 * payment_intent_data.transfer_data.destination to the seller's connected
 * account and application_fee_amount to the house share (commission + buyer fee
 * + seller fee). Stripe moves the seller share to the connected account when the
 * charge succeeds, so the later payout step never creates a second transfer for
 * these orders; it settles the payout record against the destination transfer.
 */

const CHECKOUT_MINUTES = 30

type OrderRow = Awaited<ReturnType<typeof loadOrder>>

async function loadOrder(db: DbOrTrx, orderId: string) {
  return db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirst()
}

/** House share kept by the platform: what the buyer paid minus the seller's pre-processor net. */
export function platformShareCents(order: {
  total_cents: number
  subtotal_cents: number
  shipping_cents: number
  commission_cents: number
  seller_fee_cents: number
  buyer_fee_cents: number
}): number {
  const sellerGross = order.subtotal_cents + order.shipping_cents - order.commission_cents - order.seller_fee_cents
  const share = order.total_cents - sellerGross
  if (share !== order.commission_cents + order.buyer_fee_cents + order.seller_fee_cents) {
    throw new AppError('fee_mismatch', 'Order fee columns are inconsistent.', 409)
  }
  return share
}

async function sellerConnect(db: DbOrTrx, sellerId: string) {
  return db
    .selectFrom('seller_profiles')
    .select(['stripe_account_id', 'stripe_charges_enabled', 'stripe_payouts_enabled', 'stripe_details_submitted'])
    .where('user_id', '=', sellerId)
    .executeTakeFirst()
}

export async function createStripeCheckout(
  db: Db,
  actor: Actor,
  orderId: string,
  origin: string,
  gateway: StripeGateway = getStripeGateway(),
): Promise<{ url: string; sessionId: string; reused: boolean }> {
  assertActive(actor)
  assertStripeTestMode()
  const order = await loadOrder(db, orderId)
  if (!order || order.buyer_id !== actor.id) throw new AppError('not_found', 'Order not found.', 404)
  if (order.status !== 'pending_payment') throw new AppError('order_locked', 'This order cannot be paid.', 409)
  if (!order.shipping_address) throw new AppError('address_required', 'Add a shipping address before paying.', 409)
  if (order.reserve_expires_at && order.reserve_expires_at.getTime() <= Date.now()) {
    throw new AppError('order_expired', 'The reservation for this order has expired.', 409)
  }
  const seller = await sellerConnect(db, order.seller_id)
  if (!seller?.stripe_account_id || !seller.stripe_charges_enabled) {
    throw new AppError('seller_not_onboarded', 'The seller has not finished Stripe payout setup, so this order cannot be paid yet.', 409)
  }

  if (order.stripe_checkout_session_id) {
    const existing = await gateway.retrieveCheckoutSession(order.stripe_checkout_session_id)
    if (existing.status === 'open' && existing.url) {
      return { url: existing.url, sessionId: existing.id, reused: true }
    }
    if (existing.status === 'complete') {
      throw new AppError('payment_processing', 'Payment for this order is being confirmed. Refresh in a moment.', 409)
    }
  }

  const charge = buildStripeDestinationCharge({
    buyerTotalCents: order.total_cents,
    platformFeeCents: platformShareCents(order),
    currency: order.currency,
    destinationAccount: seller.stripe_account_id,
    orderId: order.id,
  })
  const items = await db.selectFrom('order_items').selectAll().where('order_id', '=', order.id).execute()
  const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = items.map((item) => ({
    quantity: item.quantity,
    price_data: {
      currency: order.currency,
      unit_amount: item.unit_price_cents,
      product_data: { name: item.title_snapshot },
    },
  }))
  if (order.shipping_cents > 0) {
    lineItems.push({
      quantity: 1,
      price_data: { currency: order.currency, unit_amount: order.shipping_cents, product_data: { name: 'Shipping' } },
    })
  }
  if (order.buyer_fee_cents > 0) {
    lineItems.push({
      quantity: 1,
      price_data: { currency: order.currency, unit_amount: order.buyer_fee_cents, product_data: { name: 'Buyer fee' } },
    })
  }
  const lineSum = lineItems.reduce((sum, li) => sum + (li.price_data?.unit_amount ?? 0) * (li.quantity ?? 1), 0)
  if (lineSum !== charge.amount) throw new AppError('amount_mismatch', 'Order lines do not add up to the order total.', 409)

  const base = origin.replace(/\/$/, '')
  const expiresAt = Math.floor(Date.now() / 1000) + CHECKOUT_MINUTES * 60
  const session = await gateway.createCheckoutSession(
    {
      mode: 'payment',
      line_items: lineItems,
      client_reference_id: order.id,
      metadata: { orderId: order.id },
      payment_intent_data: {
        application_fee_amount: charge.application_fee_amount,
        transfer_data: charge.transfer_data,
        metadata: { orderId: order.id },
      },
      success_url: `${base}/orders/${order.id}?checkout=success`,
      cancel_url: `${base}/orders/${order.id}?checkout=canceled`,
      expires_at: expiresAt,
    },
    `checkout:${order.id}:${order.stripe_checkout_session_id ?? 'first'}`,
  )
  if (!session.url) throw new AppError('checkout_failed', 'Stripe did not return a checkout URL.', 502)
  await db
    .updateTable('orders')
    .set({ stripe_checkout_session_id: session.id, updated_at: new Date() })
    .where('id', '=', order.id)
    .execute()
  return { url: session.url, sessionId: session.id, reused: false }
}

type ChargeFacts = {
  paymentIntentId: string | null
  chargeId: string | null
  processorFeeCents: number | null
  destinationAccountId: string | null
  destinationTransferId: string | null
  amountCents: number | null
  metadataOrderId: string | null
}

async function factsFromPaymentIntent(gateway: StripeGateway, paymentIntentId: string): Promise<ChargeFacts> {
  const pi = await gateway.retrievePaymentIntent(paymentIntentId, {
    expand: ['latest_charge.balance_transaction'],
  })
  const latest = pi.latest_charge
  const charge = latest && typeof latest !== 'string' ? latest : null
  const chargeId = idOf(latest)
  let fee: number | null = null
  let transfer: string | null = null
  const destination: string | null = idOf(pi.transfer_data?.destination ?? null)
  if (charge) {
    const bt = charge.balance_transaction
    if (bt && typeof bt !== 'string') fee = bt.fee
    transfer = idOf(charge.transfer ?? null)
  }
  if (chargeId && (fee == null || (destination && !transfer))) {
    const full = await gateway.retrieveCharge(chargeId, { expand: ['balance_transaction'] })
    const bt = full.balance_transaction
    if (fee == null && bt && typeof bt !== 'string') fee = bt.fee
    transfer = transfer ?? idOf(full.transfer ?? null)
    
  }
  return {
    paymentIntentId: pi.id,
    chargeId,
    processorFeeCents: fee,
    destinationAccountId: destination,
    destinationTransferId: transfer,
    amountCents: pi.amount_received || pi.amount,
    metadataOrderId: pi.metadata.orderId || null,
  }
}

async function findOrderForPaymentIntent(db: DbOrTrx, paymentIntentId: string, metadataOrderId?: string | null) {
  if (metadataOrderId) {
    const byMeta = await loadOrder(db, metadataOrderId).catch(() => undefined)
    if (byMeta) return byMeta
  }
  const payment = await db
    .selectFrom('payments')
    .select('order_id')
    .where('provider_payment_intent_id', '=', paymentIntentId)
    .executeTakeFirst()
  return payment ? loadOrder(db, payment.order_id) : undefined
}

async function confirmStripePayment(
  db: Db,
  gateway: StripeGateway,
  eventId: string,
  facts: ChargeFacts,
  orderId: string,
  amountCents: number,
): Promise<string> {
  const order = await loadOrder(db, orderId)
  if (!order) throw new AppError('not_found', 'Order not found for payment event.', 404)
  const result = await applyProviderEvent(db, {
    provider: 'stripe',
    eventId,
    type: 'payment.succeeded',
    orderId: order.id,
    amountCents,
    processorFeeCents: facts.processorFeeCents,
    stripe: {
      paymentIntentId: facts.paymentIntentId,
      chargeId: facts.chargeId,
      destinationAccountId: facts.destinationAccountId,
      destinationTransferId: facts.destinationTransferId,
    },
  })
  if (result.status === 'already_paid' && facts.processorFeeCents != null) {
    await recordProcessorFee(db, order.id, facts.processorFeeCents)
  }
  // The buyer paid after the reservation lapsed and the order was canceled: refund in full.
  if (result.status === 'order_canceled' && facts.paymentIntentId) {
    await gateway.createRefund(
      {
        payment_intent: facts.paymentIntentId,
        reverse_transfer: Boolean(facts.destinationAccountId),
        refund_application_fee: Boolean(facts.destinationAccountId),
        metadata: { orderId: order.id, reason: 'paid_after_cancellation' },
      },
      `refund:canceled:${order.id}`,
    )
    await audit(db, order.buyer_id, 'payment.refund_canceled_order', 'order', order.id, { eventId })
    return 'refunded_canceled_order'
  }
  return result.status
}

async function recordRefund(
  db: Db,
  eventId: string,
  orderId: string,
  refundedCents: number,
  chargeCents: number,
): Promise<string> {
  if (refundedCents < chargeCents) {
    // Partial refunds are not modeled. Record the event so it is not retried forever, and flag it.
    return 'partial_refund_ignored'
  }
  const order = await loadOrder(db, orderId)
  if (!order) return 'order_not_found'
  if (!order.paid_at) return 'not_paid'
  const result = await applyProviderEvent(db, {
    provider: 'stripe',
    eventId,
    type: 'refund.succeeded',
    orderId,
    amountCents: order.total_cents,
  })
  return result.status
}

async function orderIdForCharge(db: DbOrTrx, charge: { payment_intent?: unknown; metadata?: Record<string, string> | null }) {
  const meta = charge.metadata?.orderId
  if (meta) return meta
  const pi = idOf(charge.payment_intent as string | { id: string } | null | undefined)
  if (!pi) return null
  const found = await findOrderForPaymentIntent(db, pi)
  return found?.id ?? null
}

export type WebhookOutcome = { received: true; handled: string; status?: string; duplicate?: boolean }

/** Routes a verified Stripe event. Signature verification happens in the route. */
export async function handleStripeEvent(
  db: Db,
  event: Stripe.Event,
  gateway: StripeGateway = getStripeGateway(),
): Promise<WebhookOutcome> {
  if (event.livemode) {
    throw new AppError('live_payments_blocked', 'Live Stripe events are not accepted.', 403)
  }
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const session = event.data.object
      if (session.mode !== 'payment') return { received: true, handled: event.type, status: 'ignored' }
      if (session.payment_status !== 'paid') return { received: true, handled: event.type, status: 'awaiting_payment' }
      const pi = idOf(session.payment_intent)
      const orderId = session.metadata?.orderId ?? session.client_reference_id ?? null
      if (!pi || !orderId) return { received: true, handled: event.type, status: 'missing_reference' }
      const facts = await factsFromPaymentIntent(gateway, pi)
      const status = await confirmStripePayment(db, gateway, event.id, facts, orderId, session.amount_total ?? 0)
      return { received: true, handled: event.type, status }
    }
    case 'payment_intent.succeeded': {
      const pi = event.data.object
      const order = await findOrderForPaymentIntent(db, pi.id, pi.metadata.orderId)
      if (!order) return { received: true, handled: event.type, status: 'missing_reference' }
      const facts = await factsFromPaymentIntent(gateway, pi.id)
      const status = await confirmStripePayment(db, gateway, event.id, facts, order.id, pi.amount_received || pi.amount)
      return { received: true, handled: event.type, status }
    }
    case 'charge.refunded': {
      const charge = event.data.object
      const orderId = await orderIdForCharge(db, charge)
      if (!orderId) return { received: true, handled: event.type, status: 'missing_reference' }
      const status = await recordRefund(db, event.id, orderId, charge.amount_refunded, charge.amount)
      return { received: true, handled: event.type, status }
    }
    case 'refund.created':
    case 'refund.updated': {
      const refund = event.data.object
      if (refund.status !== 'succeeded') return { received: true, handled: event.type, status: 'ignored' }
      const chargeId = idOf(refund.charge)
      let orderId = refund.metadata?.orderId ?? null
      let chargeAmount = refund.amount
      let refundedTotal = refund.amount
      if (chargeId) {
        const charge = await gateway.retrieveCharge(chargeId)
        orderId = orderId ?? (await orderIdForCharge(db, charge))
        chargeAmount = charge.amount
        refundedTotal = charge.amount_refunded
      }
      if (!orderId) return { received: true, handled: event.type, status: 'missing_reference' }
      const status = await recordRefund(db, event.id, orderId, refundedTotal, chargeAmount)
      return { received: true, handled: event.type, status }
    }
    case 'charge.dispute.created': {
      const dispute = event.data.object
      const chargeId = idOf(dispute.charge)
      let orderId: string | null = null
      if (chargeId) {
        const charge = await gateway.retrieveCharge(chargeId)
        orderId = await orderIdForCharge(db, charge)
      }
      if (!orderId) return { received: true, handled: event.type, status: 'missing_reference' }
      const order = await loadOrder(db, orderId)
      if (!order?.paid_at) return { received: true, handled: event.type, status: 'not_paid' }
      const result = await applyProviderEvent(db, {
        provider: 'stripe',
        eventId: event.id,
        type: 'charge.dispute.created',
        orderId,
        amountCents: dispute.amount,
      })
      return { received: true, handled: event.type, status: result.status }
    }
    case 'account.updated': {
      const account = event.data.object
      const updated = await storeAccountStatus(db, account)
      return { received: true, handled: event.type, status: updated ? 'updated' : 'unknown_account' }
    }
    default:
      return { received: true, handled: event.type, status: 'ignored' }
  }
}

// ---------------------------------------------------------------------------
// Connect onboarding (Express accounts, Stripe-hosted onboarding)
// ---------------------------------------------------------------------------

export type ConnectStatus = {
  accountId: string | null
  chargesEnabled: boolean
  payoutsEnabled: boolean
  detailsSubmitted: boolean
}

async function storeAccountStatus(db: DbOrTrx, account: Stripe.Account): Promise<boolean> {
  const row = await db
    .selectFrom('seller_profiles')
    .select('user_id')
    .where('stripe_account_id', '=', account.id)
    .executeTakeFirst()
  if (!row) return false
  await db
    .updateTable('seller_profiles')
    .set({
      stripe_charges_enabled: Boolean(account.charges_enabled),
      stripe_payouts_enabled: Boolean(account.payouts_enabled),
      stripe_details_submitted: Boolean(account.details_submitted),
      updated_at: new Date(),
    })
    .where('user_id', '=', row.user_id)
    .execute()
  return true
}

export async function getConnectStatus(db: DbOrTrx, sellerId: string): Promise<ConnectStatus> {
  const row = await sellerConnect(db, sellerId)
  return {
    accountId: row?.stripe_account_id ?? null,
    chargesEnabled: row?.stripe_charges_enabled ?? false,
    payoutsEnabled: row?.stripe_payouts_enabled ?? false,
    detailsSubmitted: row?.stripe_details_submitted ?? false,
  }
}

export async function startConnectOnboarding(
  db: Db,
  actor: Actor,
  origin: string,
  gateway: StripeGateway = getStripeGateway(),
): Promise<{ url: string; accountId: string }> {
  assertSeller(actor)
  assertStripeTestMode()
  let status = await getConnectStatus(db, actor.id)
  if (!status.accountId) {
    const profile = await db
      .selectFrom('seller_profiles')
      .select(['shop_name'])
      .where('user_id', '=', actor.id)
      .executeTakeFirst()
    const account = await gateway.createAccount(
      {
        type: 'express',
        email: actor.email,
        capabilities: { transfers: { requested: true }, card_payments: { requested: true } },
        business_profile: { name: profile?.shop_name ?? undefined },
        metadata: { relicmarket_user_id: actor.id },
      },
      `connect-account:${actor.id}`,
    )
    // Keep the first account if two requests raced.
    await db
      .updateTable('seller_profiles')
      .set({ stripe_account_id: account.id, updated_at: new Date() })
      .where('user_id', '=', actor.id)
      .where('stripe_account_id', 'is', null)
      .execute()
    await audit(db, actor.id, 'connect.account_created', 'seller', actor.id, { accountId: account.id })
    status = await getConnectStatus(db, actor.id)
  }
  const accountId = status.accountId as string
  const base = origin.replace(/\/$/, '')
  const link = await gateway.createAccountLink({
    account: accountId,
    type: 'account_onboarding',
    refresh_url: `${base}/sell?connect=refresh`,
    return_url: `${base}/sell?connect=return`,
  })
  return { url: link.url, accountId }
}

export async function refreshConnectStatus(
  db: Db,
  actor: Actor,
  gateway: StripeGateway = getStripeGateway(),
): Promise<ConnectStatus> {
  assertSeller(actor)
  assertStripeTestMode()
  const status = await getConnectStatus(db, actor.id)
  if (!status.accountId) return status
  const account = await gateway.retrieveAccount(status.accountId)
  await storeAccountStatus(db, account)
  return getConnectStatus(db, actor.id)
}

// ---------------------------------------------------------------------------
// Payouts
// ---------------------------------------------------------------------------

export type PayoutRunResult = {
  checked: number
  settledDestination: number
  transferred: number
  reversed: number
  skipped: number
  failed: number
}

/**
 * Settles payouts. Destination-charge payouts were paid to the seller's
 * connected account at charge time, so they are marked paid (or reversed after a
 * refund) without a new transfer. Separate-transfer payouts are transferred once,
 * keyed by payout id. Safe to run repeatedly.
 */
export async function processPayouts(
  db: DbOrTrx,
  gateway: StripeGateway | null = null,
  now = new Date(),
): Promise<PayoutRunResult> {
  const out: PayoutRunResult = { checked: 0, settledDestination: 0, transferred: 0, reversed: 0, skipped: 0, failed: 0 }
  if (paymentsMode() !== 'stripe_test') return out
  const stripe = gateway ?? getStripeGateway()

  const held = await db.selectFrom('payouts').select('order_id').where('status', '=', 'held').execute()
  for (const row of held) await refreshPayout(db, row.order_id, now)

  const candidates = await db
    .selectFrom('payouts')
    .innerJoin('orders', 'orders.id', 'payouts.order_id')
    .selectAll('payouts')
    .select(['orders.status as order_status'])
    .where('payouts.settlement_method', 'is not', null)
    .where((eb) =>
      eb.or([
        eb('payouts.status', 'in', ['eligible', 'requested', 'processing', 'failed']),
        eb.and([eb('payouts.status', '=', 'canceled'), eb('orders.status', '=', 'refunded')]),
      ]),
    )
    .execute()

  for (const payout of candidates) {
    out.checked += 1
    try {
      if (payout.settlement_method === 'destination_charge') {
        const payment = await db
          .selectFrom('payments')
          .selectAll()
          .where('order_id', '=', payout.order_id)
          .where('provider', '=', 'stripe')
          .executeTakeFirst()
        if (payout.order_status === 'refunded' || payout.status === 'canceled') {
          const refund = await db
            .selectFrom('refunds')
            .select('provider_refund_id')
            .where('order_id', '=', payout.order_id)
            .where('status', '=', 'succeeded')
            .executeTakeFirst()
          if (!refund) {
            out.skipped += 1
            continue
          }
          await db
            .updateTable('payouts')
            .set({ status: 'reversed', hold_reason: 'refunded_transfer_reversed', updated_at: now })
            .where('id', '=', payout.id)
            .execute()
          out.reversed += 1
          continue
        }
        if (payout.order_status === 'disputed') {
          out.skipped += 1
          continue
        }
        if (!['eligible', 'requested'].includes(payout.status)) {
          out.skipped += 1
          continue
        }
        let transferId = payout.provider_transfer_id ?? payment?.destination_transfer_id ?? null
        if (!transferId && payment?.provider_charge_id) {
          const charge = await stripe.retrieveCharge(payment.provider_charge_id)
          transferId = idOf(charge.transfer ?? null)
        }
        if (!transferId) {
          out.skipped += 1
          continue
        }
        await db
          .updateTable('payouts')
          .set({
            status: 'paid',
            paid_at: now,
            provider_transfer_id: transferId,
            hold_reason: 'paid_by_destination_charge',
            updated_at: now,
          })
          .where('id', '=', payout.id)
          .where('status', 'in', ['eligible', 'requested'])
          .execute()
        out.settledDestination += 1
        continue
      }

      // separate_transfer
      if (payout.status !== 'requested' && payout.status !== 'processing') {
        out.skipped += 1
        continue
      }
      const seller = await sellerConnect(db, payout.seller_id)
      const payment = await db
        .selectFrom('payments')
        .selectAll()
        .where('order_id', '=', payout.order_id)
        .where('provider', '=', 'stripe')
        .executeTakeFirst()
      if (!seller?.stripe_account_id || !seller.stripe_payouts_enabled || !payment?.provider_charge_id) {
        await db
          .updateTable('payouts')
          .set({ failure_reason: 'seller_not_onboarded_or_charge_missing', updated_at: now })
          .where('id', '=', payout.id)
          .execute()
        out.skipped += 1
        continue
      }
      const claimed = await db
        .updateTable('payouts')
        .set({ status: 'processing', updated_at: now })
        .where('id', '=', payout.id)
        .where('status', 'in', ['requested', 'processing'])
        .returning('id')
        .executeTakeFirst()
      if (!claimed) {
        out.skipped += 1
        continue
      }
      const transfer = await stripe.createTransfer(
        {
          amount: payout.amount_cents,
          currency: 'usd',
          destination: seller.stripe_account_id,
          source_transaction: payment.provider_charge_id,
          metadata: { payoutId: payout.id, orderId: payout.order_id },
        },
        `payout:${payout.id}`,
      )
      await db
        .updateTable('payouts')
        .set({ status: 'paid', paid_at: now, provider_transfer_id: transfer.id, failure_reason: null, updated_at: now })
        .where('id', '=', payout.id)
        .execute()
      out.transferred += 1
    } catch (error) {
      out.failed += 1
      await db
        .updateTable('payouts')
        .set({
          status: payout.settlement_method === 'separate_transfer' ? 'requested' : payout.status,
          failure_reason: error instanceof Error ? error.message.slice(0, 300) : 'transfer_failed',
          updated_at: now,
        })
        .where('id', '=', payout.id)
        .execute()
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Refunds
// ---------------------------------------------------------------------------

export async function refundStripeOrder(
  db: Db,
  actor: Actor,
  orderId: string,
  reason: string,
  gateway: StripeGateway = getStripeGateway(),
): Promise<{ status: string; refundId: string | null }> {
  assertStaff(actor)
  assertStripeTestMode()
  const order = await loadOrder(db, orderId)
  if (!order) throw new AppError('not_found', 'Order not found.', 404)
  if (order.status === 'refunded') {
    const done = await db.selectFrom('refunds').select('provider_refund_id').where('order_id', '=', order.id).executeTakeFirst()
    return { status: 'already_refunded', refundId: done?.provider_refund_id ?? null }
  }
  const payment = await db
    .selectFrom('payments')
    .selectAll()
    .where('order_id', '=', order.id)
    .where('provider', '=', 'stripe')
    .where('status', 'in', ['succeeded', 'disputed'])
    .executeTakeFirst()
  if (!payment) throw new AppError('not_paid', 'There is no captured Stripe payment to refund.', 409)
  if (!payment.provider_payment_intent_id) {
    throw new AppError('provider_ref_missing', 'The Stripe payment reference is missing for this order.', 409)
  }
  const existing = await db
    .selectFrom('refunds')
    .selectAll()
    .where('order_id', '=', order.id)
    .where('status', 'in', ['pending', 'succeeded'])
    .executeTakeFirst()
  if (existing?.status === 'succeeded') {
    return { status: 'already_refunded', refundId: existing.provider_refund_id }
  }
  const destination = Boolean(payment.destination_account_id)
  const refund = await gateway.createRefund(
    {
      payment_intent: payment.provider_payment_intent_id,
      reverse_transfer: destination,
      refund_application_fee: destination,
      metadata: { orderId: order.id },
    },
    `refund:${order.id}`,
  )
  if (!existing) {
    const { id } = await import('./util')
    await db
      .insertInto('refunds')
      .values({
        id: id(),
        order_id: order.id,
        payment_id: payment.id,
        amount_cents: payment.amount_cents,
        status: refund.status === 'succeeded' ? 'succeeded' : 'pending',
        reason,
        authorized_by: actor.id,
        provider_refund_id: refund.id,
        created_at: new Date(),
      })
      .execute()
  }
  await audit(db, actor.id, 'refund.authorize', 'order', order.id, { amountCents: payment.amount_cents, reason, provider: 'stripe' })
  if (refund.status === 'succeeded') {
    await applyProviderEvent(db, {
      provider: 'stripe',
      eventId: `refund:${refund.id}`,
      type: 'refund.succeeded',
      orderId: order.id,
      amountCents: order.total_cents,
    })
    await db.updateTable('refunds').set({ status: 'succeeded' }).where('order_id', '=', order.id).execute()
    await notify(db, { userId: order.buyer_id, type: 'refund', title: 'Refund issued', body: reason, href: `/orders/${order.id}` })
    return { status: 'refunded', refundId: refund.id }
  }
  return { status: 'refund_pending', refundId: refund.id }
}

export { appOrigin }
export type { OrderRow }
