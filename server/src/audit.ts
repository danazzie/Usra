import type { Db } from './db.ts';

/** One line in the activity log, by the person who is acting. The log is append-only. */
export async function logged(db: Db, e: {
  householdId: string; userId: string; personId: string; action: string; type: string; id: string; details?: Record<string, unknown>;
}) {
  await db.query(
    `INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id, details)
     VALUES ($1, 'user', $2, $3, $4, $5, $6, $7)`,
    [e.householdId, e.userId, e.personId, e.action, e.type, e.id, e.details ?? {}]);
}
