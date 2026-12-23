import Stripe from 'stripe'
import type { Actor } from './auth'
import { assertActive, assertStaff } from './auth'
import { audit } from './audit'
import { jsonb  } from './db/client'
import type {DbOrTrx} from './db/client';
import { AppError } from './errors'
import { notify } from './notify'
import { commitOrderInventory } from './orders'
import { id } from './util'

export type PaymentsMode = 'local' | 'stripe_test' | 'stripe_live' | 'blocked_live' | 'unconfigured'

export function paymentsMode(env: NodeJS.ProcessEnv = process.env): PaymentsMode {
  const key = env.STRIPE_SECRET_KEY ?? ''
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) {
    const unlocked =
      env.REAL_MONEY_ENABLED === 'true' &&
      env.PAYMENTS_SECURITY_GATE === 'passed' &&
      env.STRIPE_CONNECT_PLATFORM_APPROVED === 'true'
    return unlocked ? 'stripe_live' : 'blocked_live'
  }
  if (key.startsWith('sk_test_')) return 'stripe_test'
  if (env.LOCAL_PAYMENT_PROVIDER === 'enabled' && env.NODE_ENV !== 'production') return 'local'
  return 'unconfigured'
}

export function assertPaymentsAvailable(mode = paymentsMode()): void {
  if (mode === 'blocked_live' || mode === 'stripe_live') {
    throw new AppError(
      'live_payments_blocked',
      'Live charges stay off until Stripe Connect platform approval is recorded and the server gates are set. This deployment does not take real money.',
      403,
    )
  }
  if (mode === 'unconfigured') {
    throw new AppError('payments_unconfigured', 'Payments are not configured.', 503)
  }
}

export type ProviderEvent = {
  provider: string
  eventId: string
  type: 'payment.succeeded' | 'charge.dispute.created' | 'refund.succeeded'
  orderId: string
  amountCents: number
  processorFeeCents?: number | null
  /** Stripe references, recorded on the payment row. */
  stripe?: {
    paymentIntentId?: string | null
    chargeId?: string | null
    destinationAccountId?: string | null
    destinationTransferId?: string | null
  }
}

export async function applyProviderEvent(
  db: DbOrTrx,
  event: ProviderEvent,
): Promise<{ duplicate: boolean; status: string }> {
  return db.transaction().execute(async (trx) => {
    const inserted = await trx
      .insertInto('webhook_events')
      .values({
        id: id(),
        provider: event.provider,
        event_id: event.eventId,
        event_type: event.type,
        payload: jsonb({
          orderId: event.orderId,
          amountCents: event.amountCents,
          processorFeeCents: event.processorFeeCents ?? null,
        }),
        status: 'processed',
        created_at: new Date(),
      })
      .onConflict((oc) => oc.columns(['provider', 'event_id']).doNothing())
      .returning('id')
      .executeTakeFirst()
    if (!inserted) return { duplicate: true, status: 'duplicate' }
    const order = await trx.selectFrom('orders').selectAll().where('id', '=', event.orderId).forUpdate().executeTakeFirst()
    if (!order) throw new AppError('not_found', 'Order not found for payment event.', 404)
    if (event.type === 'payment.succeeded') {
      if (event.amountCents !== order.total_cents) {
        throw new AppError('amount_mismatch', 'Payment amount does not match the order total.', 409)
      }
      if (order.status === 'canceled') {
        // Paid after the reservation expired. Do not revive the order; the caller refunds.
        return { duplicate: false, status: 'order_canceled' }
      }
      if (order.status === 'paid' || order.paid_at) {
        if (event.processorFeeCents != null && order.processor_fee_cents == null) {
          await recordProcessorFee(trx, order.id, event.processorFeeCents)
        }
        if (event.stripe) await recordStripeRefs(trx, order.id, event.stripe)
        return { duplicate: false, status: 'already_paid' }
      }
      const now = new Date()
      const processor = event.processorFeeCents ?? null
      let sellerNet = order.seller_net_cents
      let platform = order.platform_revenue_cents
      const paidBy =
        order.fee_snapshot && typeof order.fee_snapshot === 'object'
          ? (order.fee_snapshot as { processorFeePaidBy?: string }).processorFeePaidBy
          : 'seller'
      if (processor != null && processor > 0 && paidBy === 'seller') sellerNet -= processor
      if (processor != null && processor > 0 && paidBy === 'platform') platform -= processor
      if (sellerNet < 0) throw new AppError('fee_overflow', 'Processor fee exceeds seller proceeds.', 409)
      await trx
        .insertInto('payments')
        .values({
          id: id(),
          order_id: order.id,
          provider: event.provider,
          provider_ref: event.eventId,
          amount_cents: event.amountCents,
          status: 'succeeded',
          idempotency_key: `${event.provider}:${event.eventId}`,
          created_at: now,
          confirmed_at: now,
          provider_payment_intent_id: event.stripe?.paymentIntentId ?? null,
          provider_charge_id: event.stripe?.chargeId ?? null,
          destination_account_id: event.stripe?.destinationAccountId ?? null,
          destination_transfer_id: event.stripe?.destinationTransferId ?? null,
        })
        .execute()
      await trx
        .updateTable('orders')
        .set({
          status: 'paid',
          paid_at: now,
          updated_at: now,
          processor_fee_cents: processor,
          seller_net_cents: sellerNet,
          platform_revenue_cents: platform,
        })
        .where('id', '=', order.id)
        .execute()
      await trx
        .insertInto('commissions')
        .values({
          id: id(),
          order_id: order.id,
          rate_bps:
            order.fee_snapshot && typeof order.fee_snapshot === 'object'
              ? Number((order.fee_snapshot as { commissionBps?: number }).commissionBps ?? 0)
              : 0,
          amount_cents: order.commission_cents,
          settings_snapshot: jsonb(order.fee_snapshot ?? {}),
          created_at: now,
        })
        .execute()
      await trx
        .insertInto('payouts')
        .values({
          id: id(),
          seller_id: order.seller_id,
          order_id: order.id,
          amount_cents: sellerNet,
          status: 'held',
          hold_reason: 'awaiting_fulfillment',
          available_at: null,
          requested_at: null,
          paid_at: null,
          provider_transfer_id: event.stripe?.destinationTransferId ?? null,
          settlement_method:
            event.provider === 'stripe'
              ? event.stripe?.destinationAccountId
                ? 'destination_charge'
                : 'separate_transfer'
              : null,
          destination_account_id: event.stripe?.destinationAccountId ?? null,
          created_at: now,
          updated_at: now,
        })
        .execute()
      await commitOrderInventory(trx, order.id)
      await notify(trx, {
        userId: order.buyer_id,
        type: 'payment',
        title: 'Payment confirmed',
        body: 'The server confirmed your payment. A browser success message is not confirmation.',
        href: `/orders/${order.id}`,
      })
      await notify(trx, {
        userId: order.seller_id,
        type: 'payment',
        title: 'A buyer paid',
        body: 'Payout stays held until fulfillment and fraud checks pass.',
        href: `/orders/${order.id}`,
      })
      return { duplicate: false, status: 'paid' }
    }
    if (event.type === 'charge.dispute.created') {
      const now = new Date()
      await trx
        .updateTable('orders')
        .set({ status: 'disputed', fraud_hold: true, updated_at: now })
        .where('id', '=', order.id)
        .execute()
      await trx
        .updateTable('payments')
        .set({ status: 'disputed' })
        .where('order_id', '=', order.id)
        .where('status', '=', 'succeeded')
        .execute()
      await trx
        .updateTable('payouts')
        .set({ status: 'held', hold_reason: 'chargeback', updated_at: now })
        .where('order_id', '=', order.id)
        .where('status', 'in', ['held', 'eligible', 'requested'])
        .execute()
      const open = await trx
        .selectFrom('disputes')
        .select('id')
        .where('order_id', '=', order.id)
        .where('status', '=', 'open')
        .executeTakeFirst()
      if (!open) {
        await trx
          .insertInto('disputes')
          .values({
            id: id(),
            order_id: order.id,
            opened_by: order.buyer_id,
            reason: 'Chargeback opened by the payment provider',
            details: event.eventId,
            status: 'open',
            resolution: null,
            resolved_by: null,
            created_at: now,
            resolved_at: null,
          })
          .execute()
      }
      return { duplicate: false, status: 'disputed' }
    }
    if (event.amountCents !== order.total_cents) {
      throw new AppError('partial_refund_unsupported', 'Partial refunds are not implemented.', 409)
    }
      const now = new Date()
      await trx
        .updateTable('orders')
        .set({ status: 'refunded', updated_at: now })
        .where('id', '=', order.id)
        .execute()
      await trx.updateTable('payments').set({ status: 'refunded' }).where('order_id', '=', order.id).execute()
      await trx
        .updateTable('payouts')
        .set({ status: 'canceled', hold_reason: 'refunded', updated_at: now })
        .where('order_id', '=', order.id)
        .where('status', 'in', ['held', 'eligible', 'requested'])
        .execute()
      return { duplicate: false, status: 'refunded' }
  })
}

export async function settleLocalPayment(db: DbOrTrx, actor: Actor, orderId: string): Promise<{ status: string }> {
  assertActive(actor)
  assertPaymentsAvailable()
  if (paymentsMode() !== 'local') {
    throw new AppError('wrong_provider', 'Local settlement is only available when the local payment provider is enabled.', 409)
  }
  const order = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirst()
  if (!order || order.buyer_id !== actor.id) throw new AppError('not_found', 'Order not found.', 404)
  if (!order.shipping_address) throw new AppError('address_required', 'Add a shipping address before paying.', 409)
  if (order.status !== 'pending_payment') {
    if (order.status === 'paid') return { status: 'paid' }
    throw new AppError('order_locked', 'This order cannot be paid.', 409)
  }
  const result = await applyProviderEvent(db, {
    provider: 'local',
    eventId: `local:${order.id}:succeeded`,
    type: 'payment.succeeded',
    orderId: order.id,
    amountCents: order.total_cents,
    processorFeeCents: 0,
  })
  return { status: result.status }
}

export function verifyStripeWebhook(rawBody: string, signature: string | null, env: NodeJS.ProcessEnv = process.env): Stripe.Event {
  const mode = paymentsMode(env)
  if (mode === 'blocked_live' || mode === 'stripe_live') {
    throw new AppError('live_payments_blocked', 'Live Stripe webhooks are not accepted.', 403)
  }
  if (mode !== 'stripe_test') throw new AppError('payments_unconfigured', 'Stripe test mode is not configured.', 503)
  const secret = env.STRIPE_WEBHOOK_SECRET
  const key = env.STRIPE_SECRET_KEY
  if (!secret || !key?.startsWith('sk_test_')) {
    throw new AppError('payments_unconfigured', 'Stripe test webhook secret is missing.', 503)
  }
  const stripe = new Stripe(key)
  try {
    return stripe.webhooks.constructEvent(rawBody, signature ?? '', secret)
  } catch {
    throw new AppError('invalid_signature', 'Webhook signature could not be verified.', 400)
  }
}

export function buildStripeDestinationCharge(input: {
  buyerTotalCents: number
  platformFeeCents: number
  currency: string
  destinationAccount: string
  orderId: string
}): {
  amount: number
  currency: string
  application_fee_amount: number
  transfer_data: { destination: string }
  metadata: { orderId: string }
} {
  if (!input.destinationAccount.startsWith('acct_')) {
    throw new AppError('connect_required', 'The seller has not finished Stripe Connect onboarding.', 409)
  }
  if (input.platformFeeCents < 0 || input.platformFeeCents > input.buyerTotalCents) {
    throw new AppError('invalid_fee', 'Platform fee is outside the charge amount.')
  }
  return {
    amount: input.buyerTotalCents,
    currency: input.currency,
    application_fee_amount: input.platformFeeCents,
    transfer_data: { destination: input.destinationAccount },
    metadata: { orderId: input.orderId },
  }
}

export async function refundOrder(db: DbOrTrx, actor: Actor, orderId: string, reason: string): Promise<void> {
  assertStaff(actor)
  const order = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirst()
  if (!order) throw new AppError('not_found', 'Order not found.', 404)
  const payment = await db
    .selectFrom('payments')
    .selectAll()
    .where('order_id', '=', order.id)
    .where('status', 'in', ['succeeded', 'disputed'])
    .executeTakeFirst()
  if (!payment) throw new AppError('not_paid', 'There is no captured payment to refund.', 409)
  const payout = await db.selectFrom('payouts').selectAll().where('order_id', '=', order.id).executeTakeFirst()
  if (payout && ['paid', 'processing', 'reversed'].includes(payout.status)) {
    throw new AppError('payout_sent', 'The payout already left the platform and cannot be refunded automatically.', 409)
  }
  if (payment.provider !== 'local') {
    throw new AppError(
      'provider_refund_unavailable',
      'Stripe refunds require a configured test-mode key and are not marked successful from the browser.',
      409,
    )
  }
  const now = new Date()
  await db
    .insertInto('refunds')
    .values({
      id: id(),
      order_id: order.id,
      payment_id: payment.id,
      amount_cents: payment.amount_cents,
      status: 'succeeded',
      reason,
      authorized_by: actor.id,
      provider_refund_id: `local_refund:${order.id}`,
      created_at: now,
    })
    .execute()
  await applyProviderEvent(db, {
    provider: 'local',
    eventId: `local:${order.id}:refund`,
    type: 'refund.succeeded',
    orderId: order.id,
    amountCents: payment.amount_cents,
  })
  await audit(db, actor.id, 'refund.authorize', 'order', order.id, { amountCents: payment.amount_cents, reason })
  await notify(db, {
    userId: order.buyer_id,
    type: 'refund',
    title: 'Refund authorized',
    body: reason,
    href: `/orders/${order.id}`,
  })
}

export async function reconcile(db: DbOrTrx): Promise<Array<{ code: string; orderId: string }>> {
  const problems: Array<{ code: string; orderId: string }> = []
  const paid = await db.selectFrom('orders').selectAll().where('paid_at', 'is not', null).execute()
  for (const order of paid) {
    const payment = await db
      .selectFrom('payments')
      .selectAll()
      .where('order_id', '=', order.id)
      .where('status', 'in', ['succeeded', 'refunded', 'disputed'])
      .executeTakeFirst()
    if (payment && payment.amount_cents !== order.total_cents) problems.push({ code: 'payment_amount', orderId: order.id })
    if (order.status !== 'refunded') {
      const commission = await db.selectFrom('commissions').selectAll().where('order_id', '=', order.id).executeTakeFirst()
      if (!commission) problems.push({ code: 'missing_commission', orderId: order.id })
      else if (commission.amount_cents !== order.commission_cents) problems.push({ code: 'commission_mismatch', orderId: order.id })
      const payout = await db.selectFrom('payouts').selectAll().where('order_id', '=', order.id).executeTakeFirst()
      if (!payout) problems.push({ code: 'missing_payout', orderId: order.id })
      else if (payout.status !== 'canceled' && payout.amount_cents !== order.seller_net_cents) {
        problems.push({ code: 'payout_mismatch', orderId: order.id })
      }
    }
  }
  return problems
}

/**
 * Store the processor fee reported by the provider after the order was marked paid,
 * and apply the same seller/platform adjustment applyProviderEvent makes at payment time.
 */
export async function recordProcessorFee(db: DbOrTrx, orderId: string, processorFeeCents: number): Promise<boolean> {
  if (!Number.isInteger(processorFeeCents) || processorFeeCents < 0) {
    throw new AppError('invalid_fee', 'Processor fee must be a non-negative integer.')
  }
  const run = async (trx: DbOrTrx): Promise<boolean> => {
    const order = await trx.selectFrom('orders').selectAll().where('id', '=', orderId).forUpdate().executeTakeFirst()
    if (!order || order.processor_fee_cents != null || !order.paid_at) return false
    const paidBy =
      order.fee_snapshot && typeof order.fee_snapshot === 'object'
        ? (order.fee_snapshot as { processorFeePaidBy?: string }).processorFeePaidBy
        : 'seller'
    let sellerNet = order.seller_net_cents
    let platform = order.platform_revenue_cents
    if (processorFeeCents > 0 && paidBy === 'seller') sellerNet -= processorFeeCents
    if (processorFeeCents > 0 && paidBy === 'platform') platform -= processorFeeCents
    if (sellerNet < 0) sellerNet = 0
    const now = new Date()
    await trx
      .updateTable('orders')
      .set({ processor_fee_cents: processorFeeCents, seller_net_cents: sellerNet, platform_revenue_cents: platform, updated_at: now })
      .where('id', '=', order.id)
      .execute()
    const payout = await trx.selectFrom('payouts').selectAll().where('order_id', '=', order.id).executeTakeFirst()
    if (payout && payout.settlement_method !== 'destination_charge' && ['held', 'eligible', 'requested'].includes(payout.status)) {
      // Separate transfers pay the ledger amount later, so the payout follows the adjusted net.
      await trx.updateTable('payouts').set({ amount_cents: sellerNet, updated_at: now }).where('id', '=', payout.id).execute()
    }
    // Destination-charge payouts keep the amount Stripe already moved to the seller.
    const { refreshPayout } = await import('./orders')
    await refreshPayout(trx, order.id, now)
    return true
  }
  return db.isTransaction ? run(db) : db.transaction().execute(run)
}

async function recordStripeRefs(db: DbOrTrx, orderId: string, refs: NonNullable<ProviderEvent['stripe']>): Promise<void> {
  const patch: Record<string, string> = {}
  if (refs.paymentIntentId) patch.provider_payment_intent_id = refs.paymentIntentId
  if (refs.chargeId) patch.provider_charge_id = refs.chargeId
  if (refs.destinationAccountId) patch.destination_account_id = refs.destinationAccountId
  if (refs.destinationTransferId) patch.destination_transfer_id = refs.destinationTransferId
  if (Object.keys(patch).length === 0) return
  const payment = await db.selectFrom('payments').selectAll().where('order_id', '=', orderId).where('provider', '=', 'stripe').executeTakeFirst()
  if (!payment) return
  const fill: Record<string, string> = {}
  for (const [k, v] of Object.entries(patch)) {
    if ((payment as unknown as Record<string, unknown>)[k] == null) fill[k] = v
  }
  if (Object.keys(fill).length > 0) await db.updateTable('payments').set(fill).where('id', '=', payment.id).execute()
  if (refs.destinationTransferId) {
    await db
      .updateTable('payouts')
      .set({ provider_transfer_id: refs.destinationTransferId })
      .where('order_id', '=', orderId)
      .where('provider_transfer_id', 'is', null)
      .execute()
  }
}
