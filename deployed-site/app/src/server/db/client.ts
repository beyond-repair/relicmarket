import { Kysely, PostgresDialect, sql   } from 'kysely'
import type {RawBuilder, Transaction} from 'kysely';
import pg from 'pg'
import type { Database } from './types'
import { startTelemetry } from '../telemetry'

export type Db = Kysely<Database>
export type DbOrTrx = Db | Transaction<Database>

let db: Db | null = null
let pool: pg.Pool | null = null

export function getDb(): Db {
  if (db) return db
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set')
  }
  startTelemetry()
  pool = new pg.Pool({ connectionString, max: 10 })
  db = new Kysely<Database>({
    dialect: new PostgresDialect({ pool }),
  })
  return db
}

export async function closeDb(): Promise<void> {
  if (db) {
    await db.destroy()
  }
  db = null
  pool = null
}

export function jsonb(value: unknown): RawBuilder<unknown> {
  return sql`${JSON.stringify(value)}::jsonb`
}
