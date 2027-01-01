// AP8: a repeat order with a price limit. The family approves the item, the pack and the highest price once.
// Usra orders again only inside those limits; anything else becomes a new request that waits for a new yes.
// The pharmacy and its prices are SIMULATED.
import type { Db } from '../db.ts';
import { addDays } from '../dates.ts';
import { localDate } from '../routes/week.ts';
import { execute, turn, TZ, type ActionRow, type Change, type SetState } from './actions.ts';

const PHARMACY = 'wellcare-pharmacy';
/** Order this many days before the last dose. */
export const DAYS_BEFORE = 7;
const prices: [RegExp, number][] = [[/amlodipine/i, 28], [/atorvastatin/i, 62], [/iron/i, 38], [/inhaler/i, 24], [/vitamin d/i, 32]];
/** What the pharmacy charges today. */
export const priceToday = (item: string) => prices.find(([name]) => name.test(item))?.[1] ?? 20 + (item.length % 8) * 5;
export const qar = (n: number | string) => `QAR ${Number(n) % 1 ? Number(n).toFixed(2) : Number(n)}`;
const packOf = (s: { quantity: string; unit: string }) => `${Number(s.quantity)} ${s.unit}`;

type Supply = { id: string; name: string; quantity: string; unit: string };
export async function draftRepeat(db: Db, task: { id: string; household_id: string; person_id: string }, supply: Supply, person: { name: string; home: string }, limit: number) {
  const pack = packOf(supply);
  const payload = { action: 'repeat_order', to: PHARMACY, supply_id: supply.id, item: supply.name, pack, price_limit: limit, days_before: DAYS_BEFORE, for: { name: person.name }, deliver_to: person.home };
  return (await db.query(
    `INSERT INTO usra.actions (household_id, person_id, task_id, counterparty_id, channel, kind, payload, discloses, purpose)
     SELECT $1, $2, $3, c.id, c.channel, 'repeat', $5, $6, 'Order ' || $7::text || ' for ' || $8::text || ' again each time it runs low, up to ' || $9::text || ' a pack.'
     FROM usra.counterparties c WHERE c.id = $4 RETURNING id`,
    [task.household_id, task.person_id, task.id, PHARMACY, payload,
     [`${person.name}’s name and date of birth`, `The medicine and pack: ${supply.name}, ${pack}`, 'The delivery address and your phone number'], supply.name, person.name, qar(limit)])).rows[0].id as string;
}

/** Runs only from execute(). The database refuses a standing order without this person's approval of this payload. */
export async function startRepeat(db: Db, userId: string, a: ActionRow, set: SetState, task: (status: string) => Promise<unknown>) {
  const p = a.payload, today = localDate(new Date(), TZ);
  const s = (await db.query(
    `SELECT s.runs_out_on, floor(s.quantity / s.use_per_day)::int AS days,
            EXISTS (SELECT 1 FROM usra.deliveries d WHERE d.supply_id = s.id AND d.delivered_at IS NULL AND d.window_end > now()) AS coming,
            EXISTS (SELECT 1 FROM usra.standing_orders o WHERE o.supply_id = s.id AND o.stopped_at IS NULL) AS already
     FROM usra.supplies s WHERE s.id = $1 AND s.status = 'active' AND s.use_per_day IS NOT NULL`, [p.supply_id])).rows[0];
  if (!s || s.already) {
    await turn(db, a, 'note', 'Not set up: this medicine changed after the request was prepared.');
    await set('failed', { problem: 'supply_changed' });
    await task('stopped');
    return 'refused' as const;
  }
  const low = addDays(s.runs_out_on, -DAYS_BEFORE), start = s.runs_out_on > today ? s.runs_out_on : today;
  const nextOn = s.coming ? addDays(start, s.days - DAYS_BEFORE) : low > today ? low : today;
  await db.query(
    `INSERT INTO usra.standing_orders (household_id, person_id, supply_id, counterparty_id, item, pack, price_limit_qar, next_on, action_id, payload_sha256, approved_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [a.household_id, a.person_id, p.supply_id, a.counterparty_id, p.item, p.pack, p.price_limit, nextOn, a.id, a.payload_sha256, userId]);
  await turn(db, a, 'note', `Repeat order on: ${p.item}, ${p.pack}, up to ${qar(p.price_limit)}. Nothing has been sent to the pharmacy yet.`);
  await set('confirmed', { next_on: nextOn });
  await task('done');
  return 'done' as const;
}

/** Is this order inside a standing order that is still on, and whose person may still approve? Same item, same pack, not above the limit. */
export async function insideStandingOrder(db: Db, userId: string, a: ActionRow) {
  const p = a.payload;
  if (a.kind !== 'order' || !p.standing_order_id || typeof p.price !== 'number') return false;
  return !!(await db.query(
    `SELECT 1 FROM usra.standing_orders o
     WHERE o.id = $1 AND o.stopped_at IS NULL AND o.approved_by_user_id = $2 AND o.person_id = $3 AND o.supply_id = $4 AND o.counterparty_id = $5
       AND o.item = $6 AND o.pack = $7 AND o.price_limit_qar >= $8 AND o.person_id IN (SELECT usra.my_person_ids('approve_actions'))`,
    [p.standing_order_id, userId, a.person_id, p.supply_id, a.counterparty_id, p.item, p.pack, p.price])).rowCount;
}

/** Repeat orders whose day has come, for whoever approved them. Run on read: nothing waits in memory. */
export async function runRepeats(db: Db, userId: string) {
  const today = localDate(new Date(), TZ);
  const due = (await db.query(
    `SELECT o.*, s.quantity, s.unit, s.name AS supply_name, s.status AS supply_status, floor(s.quantity / s.use_per_day)::int AS days, s.runs_out_on, p.display_name, p.managed_by_user_id, p.user_id,
            EXISTS (SELECT 1 FROM usra.tasks t WHERE t.supply_id = s.id AND t.kind = 'order' AND t.status IN ('open', 'waiting')) AS open,
            EXISTS (SELECT 1 FROM usra.deliveries d WHERE d.supply_id = s.id AND d.delivered_at IS NULL AND d.window_end > now()) AS coming
     FROM usra.standing_orders o JOIN usra.supplies s ON s.id = o.supply_id JOIN usra.persons p ON p.id = o.person_id
     WHERE o.stopped_at IS NULL AND o.next_on <= $1 AND o.approved_by_user_id = $2
       AND o.person_id IN (SELECT usra.my_person_ids('request_actions')) AND o.person_id IN (SELECT usra.my_person_ids('approve_actions'))
     FOR UPDATE OF o SKIP LOCKED`, [today, userId])).rows;
  for (const o of due) {
    if (o.supply_status !== 'active' || o.open || !o.days) continue;
    const from = o.runs_out_on > today ? o.runs_out_on : today, next = addDays(from, Math.max(1, o.days - DAYS_BEFORE));
    await db.query(`UPDATE usra.standing_orders SET next_on = $2 WHERE id = $1`, [o.id, next]);
    if (o.coming) continue;
    const price = priceToday(o.item), pack = packOf(o);
    const changes: Change[] = [
      ...(price > Number(o.price_limit_qar) ? [{ what: 'Price', was: `up to ${qar(o.price_limit_qar)}`, now: qar(price) }] : []),
      ...(pack !== o.pack ? [{ what: 'Pack', was: o.pack, now: pack }] : []),
    ];
    const name = o.display_name as string, home = o.user_id && o.user_id !== userId ? `${name}’s home` : 'Home';
    const task = (await db.query(
      `INSERT INTO usra.tasks (household_id, person_id, kind, title, need, counterparty_kind, supply_id, created_by_user_id) VALUES ($1, $2, 'order', $3, $4, 'pharmacy', $5, $6) RETURNING id`,
      [o.household_id, o.person_id, `${o.item} for ${name}`.slice(0, 200), o.item, o.supply_id, userId])).rows[0];
    const payload = {
      action: 'order_refill', to: o.counterparty_id, supply_id: o.supply_id, item: o.item, pack, price, standing_order_id: o.id, for: { name }, deliver_to: home,
      ...(changes.length ? { agreed: { after: o.action_id, changes } } : {}),
    };
    const action = (await db.query(
      `INSERT INTO usra.actions (household_id, person_id, task_id, counterparty_id, channel, kind, payload, discloses, purpose)
       VALUES ($1, $2, $3, $4, 'online_booking', 'order', $5, $6, $7) RETURNING id, household_id`,
      [o.household_id, o.person_id, task.id, o.counterparty_id, payload,
       [`${name}’s name and date of birth`, `The medicine and pack: ${o.item}, ${pack}`, 'The delivery address and your phone number'],
       changes.length ? `The ${changes.map((c) => c.what.toLowerCase()).join(' and ')} changed. Order ${o.item} for ${name}, ${pack}, ${qar(price)}.` : `Repeat order: ${o.item} for ${name}, ${pack}, ${qar(price)}.`])).rows[0];
    if (changes.length) {
      await turn(db, action, 'note', 'This is outside the repeat order you approved, so nothing was ordered. Usra asks you first.');
      continue;
    }
    await turn(db, action, 'note', `Inside the repeat order you approved: same pack, ${qar(price)} (your limit is ${qar(o.price_limit_qar)}).`);
    await db.query(`UPDATE usra.actions SET state = 'approved' WHERE id = $1`, [action.id]);
    await execute(db, userId, action.id);
  }
}
