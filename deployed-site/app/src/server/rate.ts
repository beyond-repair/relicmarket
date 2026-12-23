import { sql } from 'kysely'
import type { DbOrTrx } from './db/client'
import { AppError } from './errors'

export async function hitRateLimit(
  db: DbOrTrx,
  bucket: string,
  limit: number,
  windowSeconds: number,
): Promise<void> {
  const windowMs = windowSeconds * 1000
  const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs)
  const row = await db
    .insertInto('rate_limits')
    .values({ bucket, window_start: windowStart, count: 1 })
    .onConflict((oc) =>
      oc.columns(['bucket', 'window_start']).doUpdateSet({ count: sql`rate_limits.count + 1` }),
    )
    .returning('count')
    .executeTakeFirstOrThrow()
  if (row.count > limit) {
    throw new AppError('rate_limited', 'Too many requests. Try again shortly.', 429)
  }
}
