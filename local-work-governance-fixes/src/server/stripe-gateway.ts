import Stripe from 'stripe'
import { AppError } from './errors'
import { paymentsMode } from './payments'

/**
 * The Stripe calls RelicMarket makes. Domain code depends on this interface so
 * tests can supply a mock. Every call runs only when paymentsMode() is
 * 'stripe_test'; live keys stay refused by paymentsMode/assertStripeTestMode.
 */
export type StripeGateway = {
  createCheckoutSession: (
    params: Stripe.Checkout.SessionCreateParams,
    idempotencyKey: string,
  ) => Promise<Stripe.Checkout.Session>
  retrieveCheckoutSession: (id: string) => Promise<Stripe.Checkout.Session>
  expireCheckoutSession: (id: string) => Promise<Stripe.Checkout.Session>
  retrievePaymentIntent: (
    id: string,
    params?: Stripe.PaymentIntentRetrieveParams,
  ) => Promise<Stripe.PaymentIntent>
  retrieveCharge: (id: string, params?: Stripe.ChargeRetrieveParams) => Promise<Stripe.Charge>
  createRefund: (params: Stripe.RefundCreateParams, idempotencyKey: string) => Promise<Stripe.Refund>
  createAccount: (params: Stripe.AccountCreateParams, idempotencyKey: string) => Promise<Stripe.Account>
  retrieveAccount: (id: string) => Promise<Stripe.Account>
  createAccountLink: (params: Stripe.AccountLinkCreateParams) => Promise<Stripe.AccountLink>
  createTransfer: (params: Stripe.TransferCreateParams, idempotencyKey: string) => Promise<Stripe.Transfer>
  createTransferReversal: (
    transferId: string,
    params: Stripe.TransferCreateReversalParams,
    idempotencyKey: string,
  ) => Promise<Stripe.TransferReversal>
}

export function assertStripeTestMode(env: NodeJS.ProcessEnv = process.env): void {
  const mode = paymentsMode(env)
  if (mode === 'blocked_live' || mode === 'stripe_live') {
    throw new AppError(
      'live_payments_blocked',
      'Live Stripe keys are refused. This deployment does not take real money.',
      403,
    )
  }
  if (mode !== 'stripe_test') {
    throw new AppError('payments_unconfigured', 'Stripe test mode is not configured.', 503)
  }
  if (!env.STRIPE_SECRET_KEY?.startsWith('sk_test_')) {
    throw new AppError('payments_unconfigured', 'A Stripe test-mode secret key is required.', 503)
  }
}

let override: StripeGateway | null = null
let cached: { key: string; client: Stripe } | null = null

/** Test hook. Pass null to restore the real client. */
export function setStripeGatewayForTests(gateway: StripeGateway | null): void {
  override = gateway
}

export function getStripeGateway(): StripeGateway {
  if (override) return override
  assertStripeTestMode()
  const key = process.env.STRIPE_SECRET_KEY as string
  if (!cached || cached.key !== key) cached = { key, client: new Stripe(key) }
  const stripe = cached.client
  return {
    createCheckoutSession: (params, idempotencyKey) =>
      stripe.checkout.sessions.create(params, { idempotencyKey }),
    retrieveCheckoutSession: (id) => stripe.checkout.sessions.retrieve(id),
    expireCheckoutSession: (id) => stripe.checkout.sessions.expire(id),
    retrievePaymentIntent: (id, params) => stripe.paymentIntents.retrieve(id, params),
    retrieveCharge: (id, params) => stripe.charges.retrieve(id, params),
    createRefund: (params, idempotencyKey) => stripe.refunds.create(params, { idempotencyKey }),
    createAccount: (params, idempotencyKey) => stripe.accounts.create(params, { idempotencyKey }),
    retrieveAccount: (id) => stripe.accounts.retrieve(id),
    createAccountLink: (params) => stripe.accountLinks.create(params),
    createTransfer: (params, idempotencyKey) => stripe.transfers.create(params, { idempotencyKey }),
    createTransferReversal: (transferId, params, idempotencyKey) =>
      stripe.transfers.createReversal(transferId, params, { idempotencyKey }),
  }
}

/** Absolute origin for Stripe redirect URLs. */
export function appOrigin(requestUrl?: string | null): string {
  const configured = process.env.APP_URL?.trim()
  if (configured) return configured.replace(/\/$/, '')
  if (requestUrl) return new URL(requestUrl).origin
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  return 'http://127.0.0.1:3000'
}

export function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null
  return typeof value === 'string' ? value : value.id
}
