/** All marketplace money math uses integer cents. Rates are basis points (100 bps = 1%). */

export type FeeSettings = {
  commissionBps: number
  buyerFeeBps: number
  buyerFeeFixedCents: number
  sellerFeeBps: number
  sellerFeeFixedCents: number
  processorFeePaidBy: 'seller' | 'platform'
}

export type FeeBreakdown = {
  itemCents: number
  shippingCents: number
  commissionCents: number
  buyerFeeCents: number
  sellerFeeCents: number
  processorFeeCents: number | null
  buyerTotalCents: number
  sellerNetCents: number
  platformRevenueCents: number
}

/** Half-up rounding for non-negative amounts. */
export function percentCents(amountCents: number, bps: number): number {
  if (!Number.isInteger(amountCents) || amountCents < 0) {
    throw new Error('amountCents must be a non-negative integer')
  }
  if (!Number.isInteger(bps) || bps < 0) {
    throw new Error('bps must be a non-negative integer')
  }
  return Math.round((amountCents * bps) / 10_000)
}

/**
 * Commission is calculated on the item subtotal only, never on shipping.
 * Processor fees are not part of commission. Pass null when the processor has
 * not reported a fee yet. A known zero (local settlement, no card network) is 0.
 */
export function calculateFees(input: {
  itemCents: number
  shippingCents: number
  settings: FeeSettings
  processorFeeCents?: number | null
}): FeeBreakdown {
  const itemCents = input.itemCents
  const shippingCents = input.shippingCents
  if (!Number.isInteger(itemCents) || itemCents < 0) {
    throw new Error('itemCents must be a non-negative integer')
  }
  if (!Number.isInteger(shippingCents) || shippingCents < 0) {
    throw new Error('shippingCents must be a non-negative integer')
  }
  const commissionCents = percentCents(itemCents, input.settings.commissionBps)
  const buyerFeeCents =
    percentCents(itemCents, input.settings.buyerFeeBps) + input.settings.buyerFeeFixedCents
  const sellerFeeCents =
    percentCents(itemCents, input.settings.sellerFeeBps) + input.settings.sellerFeeFixedCents
  const processorFeeCents = input.processorFeeCents ?? null
  const buyerTotalCents = itemCents + shippingCents + buyerFeeCents
  const processorDeduction =
    processorFeeCents != null && input.settings.processorFeePaidBy === 'seller' ? processorFeeCents : 0
  const sellerNetCents = itemCents + shippingCents - commissionCents - sellerFeeCents - processorDeduction
  const platformRevenueCents =
    commissionCents +
    buyerFeeCents +
    sellerFeeCents -
    (processorFeeCents != null && input.settings.processorFeePaidBy === 'platform' ? processorFeeCents : 0)
  if (sellerNetCents < 0) {
    throw new Error('Fees exceed the seller proceeds for this order')
  }
  if (platformRevenueCents < 0) {
    throw new Error('Processor fee exceeds platform revenue for this order')
  }
  return {
    itemCents,
    shippingCents,
    commissionCents,
    buyerFeeCents,
    sellerFeeCents,
    processorFeeCents,
    buyerTotalCents,
    sellerNetCents,
    platformRevenueCents,
  }
}

export function formatMoney(cents: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100)
}
