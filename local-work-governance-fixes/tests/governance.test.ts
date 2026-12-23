import { afterEach, describe, expect, it } from 'vitest'
import { marketStatusForMode, publicRegistrationOpen } from '../src/market-status'
import { paymentsMode } from '../src/server/payments'

const saved = {
  key: process.env.STRIPE_SECRET_KEY,
  local: process.env.LOCAL_PAYMENT_PROVIDER,
  real: process.env.REAL_MONEY_ENABLED,
  gate: process.env.PAYMENTS_SECURITY_GATE,
  connect: process.env.STRIPE_CONNECT_PLATFORM_APPROVED,
}

function setEnv(values: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
}

afterEach(() => {
  setEnv({
    STRIPE_SECRET_KEY: saved.key,
    LOCAL_PAYMENT_PROVIDER: saved.local,
    REAL_MONEY_ENABLED: saved.real,
    PAYMENTS_SECURITY_GATE: saved.gate,
    STRIPE_CONNECT_PLATFORM_APPROVED: saved.connect,
  })
})

describe('market status and public registration', () => {
  it('closes the market and public registration when payments are unconfigured', () => {
    setEnv({ STRIPE_SECRET_KEY: undefined, LOCAL_PAYMENT_PROVIDER: undefined })
    expect(paymentsMode()).toBe('unconfigured')
    const status = marketStatusForMode(paymentsMode())
    expect(status).toBe('closed')
    expect(publicRegistrationOpen(status)).toBe(false)
  })

  it('keeps the market closed and registration closed for live keys, even with every gate set', () => {
    setEnv({ STRIPE_SECRET_KEY: 'sk_live_placeholder', LOCAL_PAYMENT_PROVIDER: undefined })
    expect(marketStatusForMode(paymentsMode())).toBe('closed')
    setEnv({ REAL_MONEY_ENABLED: 'true', PAYMENTS_SECURITY_GATE: 'passed', STRIPE_CONNECT_PLATFORM_APPROVED: 'true' })
    expect(paymentsMode()).toBe('stripe_live')
    const status = marketStatusForMode(paymentsMode())
    expect(status).toBe('closed')
    expect(publicRegistrationOpen(status)).toBe(false)
  })

  it('treats Stripe test mode as test, and opens registration there', () => {
    setEnv({ STRIPE_SECRET_KEY: 'sk_test_placeholder' })
    const status = marketStatusForMode(paymentsMode())
    expect(status).toBe('test')
    expect(publicRegistrationOpen(status)).toBe(true)
  })

  it('treats development local settlement as local, and opens registration there', () => {
    setEnv({ STRIPE_SECRET_KEY: undefined, LOCAL_PAYMENT_PROVIDER: 'enabled' })
    const status = marketStatusForMode(paymentsMode())
    expect(status).toBe('local')
    expect(publicRegistrationOpen(status)).toBe(true)
  })
})
