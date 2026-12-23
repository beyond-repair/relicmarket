import { AppError } from './errors'

/** Parse a dollar string into integer cents. The browser never supplies the fee math. */
export function dollarsToCents(input: string): number {
  const trimmed = input.trim().replace(/^\$/, '')
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    throw new AppError('invalid_price', 'Enter a price in dollars and cents, such as 12.50.')
  }
  const [whole, fraction = ''] = trimmed.split('.')
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(cents) || cents > 100_000_000) {
    throw new AppError('invalid_price', 'That price is outside the supported range.')
  }
  return cents
}
