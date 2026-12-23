import { sql } from 'kysely'
import type { DbOrTrx } from './client'

export async function resetMutableData(db: DbOrTrx): Promise<void> {
  await sql`TRUNCATE users CASCADE`.execute(db)
}
