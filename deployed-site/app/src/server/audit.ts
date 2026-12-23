import { jsonb  } from './db/client'
import type {DbOrTrx} from './db/client';
import { id } from './util'

export async function audit(
  db: DbOrTrx,
  actorId: string,
  action: string,
  entityType: string,
  entityId: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await db
    .insertInto('admin_audit_logs')
    .values({
      id: id(),
      actor_id: actorId,
      action,
      entity_type: entityType,
      entity_id: entityId,
      metadata: jsonb(metadata),
      created_at: new Date(),
    })
    .execute()
}
