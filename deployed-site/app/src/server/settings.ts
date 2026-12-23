import { jsonb  } from './db/client'
import type {DbOrTrx} from './db/client';
import type { FeeSettings } from './money'
import { DEFAULT_POLICIES } from './policies'

export type MarketplaceSettings = FeeSettings & {
  minPayoutCents: number
  payoutHoldHours: number
  auctionExtensionWindowSeconds: number
  auctionExtensionSeconds: number
  auctionMaxExtensions: number
  defaultMinIncrementCents: number
  rareFindMinCents: number
  currency: string
  siteName: string
  policies: Record<string, string>
}

const DEFAULTS = {
  commission_bps: 700,
  buyer_fee_bps: 0,
  buyer_fee_fixed_cents: 0,
  seller_fee_bps: 0,
  seller_fee_fixed_cents: 0,
  min_payout_cents: 1000,
  payout_hold_hours: 48,
  processor_fee_paid_by: 'seller' as const,
  auction_extension_window_seconds: 120,
  auction_extension_seconds: 120,
  auction_max_extensions: 20,
  default_min_increment_cents: 100,
  rare_find_min_cents: 25000,
  currency: 'usd',
  site_name: 'RelicMarket',
}

export async function ensureDefaultSettings(db: DbOrTrx): Promise<void> {
  const existing = await db.selectFrom('marketplace_settings').select('id').where('id', '=', 1).executeTakeFirst()
  if (existing) return
  await db
    .insertInto('marketplace_settings')
    .values({
      id: 1,
      ...DEFAULTS,
      policies: jsonb(DEFAULT_POLICIES),
      updated_at: new Date(),
      updated_by: null,
    })
    .execute()
}

export async function getSettings(db: DbOrTrx): Promise<MarketplaceSettings> {
  await ensureDefaultSettings(db)
  const row = await db.selectFrom('marketplace_settings').selectAll().where('id', '=', 1).executeTakeFirstOrThrow()
  const policies =
    row.policies && typeof row.policies === 'object'
      ? { ...DEFAULT_POLICIES, ...(row.policies as Record<string, string>) }
      : { ...DEFAULT_POLICIES }
  return {
    commissionBps: row.commission_bps,
    buyerFeeBps: row.buyer_fee_bps,
    buyerFeeFixedCents: row.buyer_fee_fixed_cents,
    sellerFeeBps: row.seller_fee_bps,
    sellerFeeFixedCents: row.seller_fee_fixed_cents,
    processorFeePaidBy: row.processor_fee_paid_by,
    minPayoutCents: row.min_payout_cents,
    payoutHoldHours: row.payout_hold_hours,
    auctionExtensionWindowSeconds: row.auction_extension_window_seconds,
    auctionExtensionSeconds: row.auction_extension_seconds,
    auctionMaxExtensions: row.auction_max_extensions,
    defaultMinIncrementCents: row.default_min_increment_cents,
    rareFindMinCents: row.rare_find_min_cents,
    currency: row.currency,
    siteName: row.site_name,
    policies,
  }
}

export function toFeeSettings(settings: MarketplaceSettings): FeeSettings {
  return {
    commissionBps: settings.commissionBps,
    buyerFeeBps: settings.buyerFeeBps,
    buyerFeeFixedCents: settings.buyerFeeFixedCents,
    sellerFeeBps: settings.sellerFeeBps,
    sellerFeeFixedCents: settings.sellerFeeFixedCents,
    processorFeePaidBy: settings.processorFeePaidBy,
  }
}
