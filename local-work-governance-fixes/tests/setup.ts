import { afterAll, beforeAll, beforeEach } from 'vitest'
import { seedCatalog } from '../src/server/catalog'
import { closeDb, getDb } from '../src/server/db/client'
import { migrate } from '../src/server/db/migrate'
import { resetMutableData } from '../src/server/db/reset'
import { ensureDefaultSettings } from '../src/server/settings'

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')
  process.env.LOCAL_PAYMENT_PROVIDER = 'enabled'
  process.env.NODE_ENV = 'test'
  process.env.REAL_MONEY_ENABLED = 'false'
  await migrate()
  await seedCatalog(getDb())
})

beforeEach(async () => {
  await resetMutableData(getDb())
  await ensureDefaultSettings(getDb())
})

afterAll(async () => {
  await closeDb()
})
