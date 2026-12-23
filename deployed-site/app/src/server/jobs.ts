import { sql } from 'kysely'
import { closeDueAuctions } from './auctions'
import type { DbOrTrx } from './db/client'
import { releaseOrderInventory, refreshPayout } from './orders'

export async function runJobs(db: DbOrTrx, now = new Date()): Promise<{ closed: number; expiredOrders: number; payoutsChecked: number }> {
  const closed = await closeDueAuctions(db, now)
  const expired = await db
    .selectFrom('orders')
    .select('id')
    .where('status', '=', 'pending_payment')
    .where('reserve_expires_at', 'is not', null)
    .where('reserve_expires_at', '<=', now)
    .execute()
  for (const order of expired) {
    await db.transaction().execute(async (trx) => {
      const current = await trx.selectFrom('orders').selectAll().where('id', '=', order.id).forUpdate().executeTakeFirst()
      if (!current || current.status !== 'pending_payment') return
      await releaseOrderInventory(trx, current.id)
      await trx
        .updateTable('orders')
        .set({ status: 'canceled', canceled_at: now, updated_at: now })
        .where('id', '=', current.id)
        .execute()
    })
  }
  const held = await db.selectFrom('payouts').select('order_id').where('status', '=', 'held').execute()
  for (const payout of held) await refreshPayout(db, payout.order_id, now)
  await db.deleteFrom('rate_limits').where('window_start', '<', sql<Date>`now() - interval '2 days'`).execute()
  return { closed: closed.length, expiredOrders: expired.length, payoutsChecked: held.length }
}
