// The booking agent as a LangGraph graph (course spec 3.1: a multi-step workflow with branches,
// loops and a human in the loop).
//
//   START → find_options ─┬─ no free time before the due date ─────────────────────────→ END (no_times)
//                         └→ choose ⏸ (the family picks a time) ─┬─ stop ───────────────→ END (stopped)
//                                                                 └→ draft ─┬─ time just taken → find_options (loop, at most 3)
//                                                                           └→ approve ⏸ (press and hold) ─┬─ no ────────→ END (declined)
//                                                                                                           ├─ other time → draft (loop)
//                                                                                                           └─ yes → book ─┬─ confirmed ─→ END (booked)
//                                                                                                                          ├─ taken ─────→ find_options (loop)
//                                                                                                                          └─ clinic changed the time or price → approve ⏸ (a new yes)
//
// ⏸ = interrupt(): the graph stops, its state is checkpointed under the task id, and the app's next
// request resumes it with the family's answer (Command({ resume })).
//
// The steps themselves are the existing, tested functions in actions.ts, and the database stays the
// source of truth: an approval row bound to the exact payload is written by the route before the
// graph is resumed, and execute() refuses without it. So the graph decides the order of steps, but
// it can never book on its own: two independent checks guard the one step that acts in the world.
import { Annotation, Command, END, MemorySaver, START, StateGraph, interrupt } from '@langchain/langgraph';

import { asAgent, asUser } from '../db.ts';
import { listPeople } from '../people.ts';
import { draftBooking, execute, findOptions, personForDraft } from './actions.ts';

const MAX_ATTEMPTS = 3;

type OptionSummary = { counterpartyId: string; name: string; why: string; slots: { id: string; startsAt: string; clash: string | null }[] };
export type Outcome = 'booked' | 'declined' | 'stopped' | 'no_times' | 'needs_family' | 'refused';
/** What the graph is waiting for, as the app sees it. */
export type Pause =
  | { step: 'choose'; options: OptionSummary[] }
  | { step: 'approve'; actionId: string; purpose: string; discloses: string[]; payloadSha256: string };
export type ChooseAnswer = { slotId: string } | { stop: true };
export type ApproveAnswer = { decision: 'approve' | 'decline'; by: string } | { decision: 'change'; slotId: string };

const last = <T>(fallback: T) => Annotation<T>({ reducer: (_, next) => next, default: () => fallback });
const State = Annotation.Root({
  taskId: Annotation<string>,
  userId: Annotation<string>,                 // who asked; the approver is in the approve answer
  options: last<OptionSummary[]>([]),
  slotId: last<string | null>(null),
  actionId: last<string | null>(null),
  attempts: last(0),
  outcome: last<Outcome | null>(null),
  reference: last<string | null>(null),
});
type S = typeof State.State;

/** BK2: places and free times, best first. Branch: none at all ends the run. */
async function findNode(s: S) {
  const found = await asUser(s.userId, async (db) => {
    const t = (await db.query(`SELECT * FROM usra.tasks WHERE id = $1`, [s.taskId])).rows[0];
    if (!t || t.status !== 'open') return null;
    return findOptions(db, s.userId, t, await listPeople(db, s.userId));
  });
  if (!found) return new Command({ update: { outcome: 'stopped' }, goto: END });
  const options = found.options.filter((o) => o.slots.length).map((o) => ({
    counterpartyId: o.counterpartyId, name: o.name, why: o.why,
    slots: o.slots.map((x) => ({ id: x.id, startsAt: x.startsAt.toISOString(), clash: x.clash })),
  }));
  if (!options.length) return new Command({ update: { outcome: 'no_times', options }, goto: END });
  return new Command({ update: { options }, goto: 'choose' });
}

/** Human in the loop 1: the family chooses a place and time. */
function chooseNode(s: S) {
  const answer = interrupt<Pause, ChooseAnswer>({ step: 'choose', options: s.options });
  if (!('slotId' in answer)) return new Command({ update: { outcome: 'stopped' }, goto: END });
  return new Command({ update: { slotId: answer.slotId }, goto: 'draft' });
}

/** The Navigator drafts the booking: what will be sent, and what it discloses. Nothing is sent. */
async function draftNode(s: S) {
  const { t, person } = await asUser(s.userId, async (db) => {
    const t = (await db.query(`SELECT * FROM usra.tasks WHERE id = $1`, [s.taskId])).rows[0];
    return { t, person: await personForDraft(db, t.person_id) };
  });
  const actionId = await asAgent(s.userId, (db) => draftBooking(db, t, s.slotId!, person));
  if (actionId) return new Command({ update: { actionId }, goto: 'approve' });
  // Loop: the time was taken while the family was choosing. Look again, a few times at most.
  if (s.attempts + 1 >= MAX_ATTEMPTS) return new Command({ update: { outcome: 'needs_family' }, goto: END });
  return new Command({ update: { attempts: s.attempts + 1, slotId: null }, goto: 'find_options' });
}

/** Human in the loop 2: yes (press and hold), no, or another time. */
async function approveNode(s: S) {
  const a = await asUser(s.userId, async (db) =>
    (await db.query(`SELECT purpose, discloses, payload_sha256 FROM usra.actions WHERE id = $1`, [s.actionId])).rows[0]);
  const answer = interrupt<Pause, ApproveAnswer>({
    step: 'approve', actionId: s.actionId!, purpose: a.purpose, discloses: a.discloses, payloadSha256: Buffer.from(a.payload_sha256).toString('hex'),
  });
  if (answer.decision === 'change') return new Command({ update: { slotId: answer.slotId }, goto: 'draft' });
  if (answer.decision === 'decline') return new Command({ update: { outcome: 'declined' }, goto: END });
  return new Command({ update: { userId: answer.by }, goto: 'book' });
}

/** The Follow-through Coordinator books (simulated clinic). Loop: the slot went at the last second. */
async function bookNode(s: S) {
  const result = await asAgent(s.userId, (db) => execute(db, s.userId, s.actionId!));
  if (result === 'done') {
    const reference = await asUser(s.userId, async (db) =>
      (await db.query(`SELECT result->>'reference' AS r FROM usra.actions WHERE id = $1`, [s.actionId])).rows[0]?.r ?? null);
    return new Command({ update: { outcome: 'booked', reference }, goto: END });
  }
  // AP6: the clinic answered with something else. That is a new request, and the family is asked again.
  if (result === 'changed') {
    const actionId = await asUser(s.userId, async (db) =>
      (await db.query(`SELECT result->>'replaced_by' AS id FROM usra.actions WHERE id = $1`, [s.actionId])).rows[0].id as string);
    return new Command({ update: { actionId }, goto: 'approve' });
  }
  if (result === 'refused') return new Command({ update: { outcome: 'refused' }, goto: END });
  if (s.attempts + 1 >= MAX_ATTEMPTS) return new Command({ update: { outcome: 'needs_family' }, goto: END });
  return new Command({ update: { attempts: s.attempts + 1, actionId: null, slotId: null }, goto: 'find_options' });
}

// One checkpoint thread per task. MemorySaver keeps them in this process: after a server restart the
// routes fall back to calling the same steps directly, because every step's state is in the database.
const checkpointer = new MemorySaver();

export const bookingGraph = new StateGraph(State)
  .addNode('find_options', findNode, { ends: ['choose', END] })
  .addNode('choose', chooseNode, { ends: ['draft', END] })
  .addNode('draft', draftNode, { ends: ['approve', 'find_options', END] })
  .addNode('approve', approveNode, { ends: ['book', 'draft', END] })
  .addNode('book', bookNode, { ends: ['find_options', 'approve', END] })
  .addEdge(START, 'find_options')
  .compile({ checkpointer, name: 'Booking agent' });

const thread = (taskId: string) => ({ configurable: { thread_id: taskId }, runName: 'Booking agent', metadata: { task_id: taskId } });

export type Run = { pause: Pause | null; outcome: Outcome | null; actionId: string | null; reference: string | null };

async function runOf(taskId: string): Promise<Run> {
  const snapshot = await bookingGraph.getState(thread(taskId));
  const pause = (snapshot.tasks.flatMap((t) => t.interrupts)[0]?.value ?? null) as Pause | null;
  const v = snapshot.values as Partial<S>;
  return { pause, outcome: v.outcome ?? null, actionId: v.actionId ?? null, reference: v.reference ?? null };
}

/** Starts the agent for a new booking task; it runs until it needs the family. */
export async function startBooking(taskId: string, userId: string) {
  await bookingGraph.invoke({ taskId, userId }, thread(taskId));
  return runOf(taskId);
}

/** What the agent is waiting for on this task, or null if it isn't running here (finished, or the server restarted). */
export async function waitingFor(taskId: string) {
  return (await runOf(taskId)).pause;
}

/** Resumes the agent with the family's answer. */
export async function resumeBooking(taskId: string, answer: ChooseAnswer | ApproveAnswer) {
  await bookingGraph.invoke(new Command({ resume: answer }), thread(taskId));
  return runOf(taskId);
}
