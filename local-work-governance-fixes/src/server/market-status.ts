import { marketStatusForMode } from '../market-status'
import type { MarketStatus } from '../market-status'
import { paymentsMode } from './payments'

/** Server-side market status derived from the payments mode. Never exposes keys. */
export function currentMarketStatus(): MarketStatus {
  return marketStatusForMode(paymentsMode())
}
