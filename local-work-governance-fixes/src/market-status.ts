import type { PaymentsMode } from './server/payments'

/**
 * What the public site may truthfully offer right now.
 * - closed: payments are unconfigured, or a live key is present. Live charges are refused in this
 *   release (see payOrderAction and assertPaymentsAvailable), so live keys never count as "open".
 * - test: Stripe test-mode keys are configured. Checkout works with Stripe test cards only.
 * - local: development-only local settlement (never in production).
 */
export type MarketStatus = 'closed' | 'test' | 'local'

export function marketStatusForMode(mode: PaymentsMode): MarketStatus {
  if (mode === 'stripe_test') return 'test'
  if (mode === 'local') return 'local'
  return 'closed'
}

/** True when a buyer could complete a checkout on this deployment (test or local settlement). */
export function checkoutWorks(status: MarketStatus): boolean {
  return status !== 'closed'
}

/**
 * Decision (Dec 23, 2026, governance review): while payments are unavailable, new public
 * registration is closed. Existing accounts can still sign in.
 */
export function publicRegistrationOpen(status: MarketStatus): boolean {
  return checkoutWorks(status)
}

export const CONTACT_EMAIL = 'atomic.dream.labs@gmail.com'

export const NOT_OPEN_NOTICE =
  'Buying and selling are not open yet. Checkout is not switched on, so nothing on RelicMarket can be bought or paid for right now.'

export const TEST_MODE_NOTICE =
  'RelicMarket is in Stripe test mode. Checkout accepts Stripe test cards only, and no real money is charged.'
