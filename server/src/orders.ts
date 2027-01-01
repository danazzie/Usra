// MS4: where a medicine's reorder stands, for the medicine list and the reminders.
import { priceToday, qar } from './agents/repeat.ts';
import type { Db } from './db.ts';

export type OrderState = { taskId: string | null; /** Already ordered: when it comes. */ comingAt: Date | null;
  /** AP8: orders itself inside these limits. setUpId: that request still waits for an answer. */
  repeat: { limit: string; nextOn: string } | null; setUpId: string | null; priceToday: number };

/** One line per supply. An order under way is opened again rather than made twice. */
export async function orderStates(db: Db, supplyIds: string[]): Promise<Map<string, OrderState>> {
  if (!supplyIds.length) return new Map();
  const { rows } = await db.query(
    `SELECT s.id, (SELECT t.id FROM usra.tasks t WHERE t.supply_id = s.id AND t.kind = 'order' AND t.status IN ('open', 'waiting') ORDER BY t.created_at DESC LIMIT 1) AS task_id,
            (SELECT min(d.window_start) FROM usra.deliveries d WHERE d.supply_id = s.id AND d.delivered_at IS NULL AND d.window_end > now()) AS coming_at,
            (SELECT t.id FROM usra.tasks t WHERE t.supply_id = s.id AND t.kind = 'repeat' AND t.status = 'open' LIMIT 1) AS set_up_id,
            s.name, o.price_limit_qar, o.next_on
     FROM usra.supplies s LEFT JOIN usra.standing_orders o ON o.supply_id = s.id AND o.stopped_at IS NULL WHERE s.id = ANY($1)`, [supplyIds]);
  return new Map(rows.map((r) => [r.id, { taskId: r.task_id, comingAt: r.coming_at, repeat: r.next_on ? { limit: qar(r.price_limit_qar), nextOn: r.next_on } : null, setUpId: r.set_up_id, priceToday: priceToday(r.name) }]));
}
