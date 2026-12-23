import { describe, expect, it } from 'vitest'
import { calculateFees, percentCents } from '../src/server/money'

const base = {
  commissionBps: 700,
  buyerFeeBps: 0,
  buyerFeeFixedCents: 0,
  sellerFeeBps: 0,
  sellerFeeFixedCents: 0,
  processorFeePaidBy: 'seller' as const,
}

describe('money', () => {
  it('keeps commission separate from processor fees on a $100 sale at 7%', () => {
    const fees = calculateFees({ itemCents: 10_000, shippingCents: 0, settings: base, processorFeeCents: null })
    expect(fees.commissionCents).toBe(700)
    expect(fees.platformRevenueCents).toBe(700)
    expect(fees.sellerNetCents).toBe(9300)
    expect(fees.buyerTotalCents).toBe(10_000)
    expect(fees.processorFeeCents).toBeNull()
  })

  it('passes shipping to the seller and does not commission it', () => {
    const fees = calculateFees({ itemCents: 10_000, shippingCents: 500, settings: base, processorFeeCents: 0 })
    expect(fees.commissionCents).toBe(700)
    expect(fees.buyerTotalCents).toBe(10_500)
    expect(fees.sellerNetCents).toBe(9800)
  })

  it('deducts a known processor fee from the seller without changing commission', () => {
    const fees = calculateFees({ itemCents: 10_000, shippingCents: 500, settings: base, processorFeeCents: 320 })
    expect(fees.commissionCents).toBe(700)
    expect(fees.platformRevenueCents).toBe(700)
    expect(fees.sellerNetCents).toBe(9480)
  })

  it('adds configurable buyer and seller fees from settings', () => {
    const fees = calculateFees({
      itemCents: 10_000,
      shippingCents: 0,
      settings: { ...base, buyerFeeBps: 200, buyerFeeFixedCents: 30, sellerFeeBps: 100, sellerFeeFixedCents: 15 },
    })
    expect(fees.buyerFeeCents).toBe(230)
    expect(fees.sellerFeeCents).toBe(115)
    expect(fees.commissionCents).toBe(700)
    expect(fees.buyerTotalCents).toBe(10_230)
    expect(fees.sellerNetCents).toBe(9185)
    expect(fees.platformRevenueCents).toBe(1045)
  })

  it('rounds half-up and rejects negative amounts', () => {
    expect(percentCents(1, 700)).toBe(0)
    expect(percentCents(10, 700)).toBe(1)
    expect(() => percentCents(-1, 700)).toThrow()
  })
})
