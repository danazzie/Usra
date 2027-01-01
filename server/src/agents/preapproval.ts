// IC5: insurance pre-approval. Usra prepares the request, the family approves it, the insurer asks for the
// doctor's letter, the family chooses and approves that too, and Usra follows the answer until it comes.
// Every step that sends something is its own action with its own approval. The insurer is SIMULATED.
import { randomInt } from 'node:crypto';

import type { Db } from '../db.ts';
import { addDays } from '../dates.ts';
import { localDate } from '../routes/week.ts';
import { lowerFirst, plainName, turn, TZ, type ActionRow, type PersonForDraft, type SetState } from './actions.ts';

type Letter = { id: string; title: string };
type Task = { id: string; household_id: string; person_id: string; need: string };
/** How long the simulated insurer takes. A real one takes days: the wording says so. */
const ANSWER_MS = 45_000;

export const insurerOf = async (db: Db, name: string | undefined) => (name ? (await db.query<{ id: string; name: string }>(
  `SELECT id, name FROM usra.counterparties WHERE kind = 'insurer' AND replace(name, ' (demo)', '') = $1`, [name])).rows[0] : undefined);

/** Drafts one message to the insurer. With a letter it is the follow-up the insurer asked for. Nothing is sent yet. */
export async function draftPreapproval(db: Db, task: Task, person: PersonForDraft, insurer: { id: string; name: string }, more?: { letter: Letter; reference: string }) {
  const name = person.display_name, card = person.card!, to = plainName(insurer.name), treatment = lowerFirst(task.need);
  const payload = {
    action: more ? 'send_letter' : 'request_preapproval', to: insurer.id, treatment: task.need, for: { name, date_of_birth: person.date_of_birth },
    insurance: { insurer: card.insurer_name, member_number: card.member_number }, ...(more ? { letter: more.letter, reference: more.reference } : {}),
  };
  const discloses = more
    ? [`The letter “${more.letter.title}”`, `The request number, ${more.reference}`]
    : [`${name}’s name and date of birth`, `The insurance card number, ending ${card.member_number.replace(/\s/g, '').slice(-2)}`, `What the approval is for: ${treatment}`];
  await db.query(`UPDATE usra.actions SET state = 'declined' WHERE task_id = $1 AND state = 'awaiting_approval'`, [task.id]);
  return (await db.query(
    `INSERT INTO usra.actions (household_id, person_id, task_id, counterparty_id, channel, kind, payload, discloses, purpose, created_at)
     VALUES ($1, $2, $3, $4, 'online_booking', 'preapproval', $5, $6, $7, clock_timestamp()) RETURNING id`,
    [task.household_id, task.person_id, task.id, insurer.id, payload, discloses,
     more ? `Send ${to} the letter it asked for, so it can decide on ${treatment} for ${name}.` : `Ask ${to} to approve ${treatment} for ${name}.`])).rows[0].id as string;
}

/** The person's filed documents, those that mention the treatment first. The family chooses: Usra never picks one to send. */
export async function lettersFor(db: Db, personId: string, need: string): Promise<(Letter & { mentions: boolean })[]> {
  const words = (need.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !['the', 'for', 'and', 'scan', 'test', 'right', 'left'].includes(w));
  return (await db.query(
    `SELECT i.id, coalesce(i.title, i.original_filename, 'Document') AS title,
            EXISTS (SELECT 1 FROM usra.document_chunks c WHERE c.inbox_item_id = i.id AND lower(c.content) LIKE ANY ($2)) AS mentions
     FROM usra.inbox_items i WHERE i.person_id = $1 AND i.status = 'filed' AND i.source_channel <> 'voice'
     ORDER BY mentions DESC, i.document_date DESC NULLS LAST LIMIT 6`, [personId, words.map((w) => `%${w}%`)])).rows;
}

/** Runs only from execute(), after the approval is checked. */
export async function askInsurer(db: Db, a: ActionRow, set: SetState, task: (status: string) => Promise<unknown>) {
  const p = a.payload, treatment = lowerFirst(p.treatment);
  if (p.letter) {
    await turn(db, a, 'out', `Request ${p.reference}: here is the letter you asked for, “${p.letter.title}”.`);
    await turn(db, a, 'in', `Thank you. Request ${p.reference} is complete. We answer within 2 working days.`);
    await set('waiting_reply', { reference: p.reference, sent_at: new Date().toISOString() });
    await task('waiting');
    return 'waiting' as const;
  }
  const reference = `PA-${randomInt(20000, 99999)}`;
  await turn(db, a, 'out', `Pre-approval request for ${p.for.name}: ${treatment}. Member number ending ${String(p.insurance.member_number).replace(/\s/g, '').slice(-2)}.`);
  await turn(db, a, 'in', `We have your request, number ${reference}. Before we can decide, please send the doctor’s letter that asks for it.`);
  await set('needs_family', { problem: 'letter_needed', reference });
  await task('open');
  return 'waiting' as const;
}

/** The insurer's answer, once it is due. Run on read. The update comes first, so two readers never file it twice. */
export async function insurerAnswers(db: Db) {
  const due = (await db.query(
    `SELECT a.*, c.name AS counterparty_name FROM usra.actions a JOIN usra.counterparties c ON c.id = a.counterparty_id
     WHERE a.kind = 'preapproval' AND a.state = 'waiting_reply' AND (a.result->>'sent_at')::timestamptz <= now() - make_interval(secs => $1)`, [ANSWER_MS / 1000])).rows as ActionRow[];
  for (const a of due) {
    const no = /cosmetic|whitening|botox/i.test(a.payload.treatment), until = addDays(localDate(new Date(), TZ), 30);
    const ended = await db.query(
      `UPDATE usra.actions SET state = $2, result = result || $3 WHERE id = $1 AND state = 'waiting_reply'`,
      [a.id, no ? 'failed' : 'confirmed', no ? { problem: 'insurer_no' } : { valid_until: until, your_part: 'QAR 200' }]);
    if (!ended.rowCount) continue;
    const treatment = lowerFirst(a.payload.treatment);
    await turn(db, a, 'in', no
      ? `Request ${a.result.reference}: not approved. The plan does not cover ${treatment} for cosmetic reasons. You can ask us to look again within 30 days.`
      : `Request ${a.result.reference}: approved. ${a.payload.treatment} for ${a.payload.for.name}, until ${until.split('-').reverse().join('/')}. Your part is QAR 200, paid at the clinic.`);
    await db.query(`UPDATE usra.tasks SET status = $2, updated_at = now() WHERE id = $1`, [a.task_id, no ? 'stopped' : 'done']);
  }
}
