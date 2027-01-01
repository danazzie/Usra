/** Shapes the Usra server returns. Keep in step with server/src. */
export type Relation = 'self' | 'managed' | 'shared' | 'member';

export type Person = {
  id: string;
  name: string;
  relationship: string | null;
  relation: Relation;
  /** "You", "Your son, 6", "Your mother" */
  label: string;
  age: number | null;
  isMinor: boolean;
  canOpen: boolean;
  householdId: string;
  scopes: string[];
};

export type Me = {
  user: { id: string; email: string | null; name: string | null };
  household: { id: string; name: string | null; plan: string; country_code: string; timezone: string; role: string } | null;
  people: Person[];
  /** OP1: a person at Usra, with no family of their own here. */
  operator: boolean;
};

export type CalendarItem = {
  id: string;
  eventId: string;
  personId: string;
  kind: string;
  title: string;
  place: string | null;
  notes: string | null;
  date: string;
  time: string | null;
  endTime: string | null;
  status: 'scheduled' | 'done' | 'cancelled';
  past: boolean;
  repeats: boolean;
  fromDocument: boolean;
};

export type PersonRecord = {
  person: Person;
  allergies: { status: 'not_recorded' | 'none_known' | 'listed'; items: { id: string; name: string; reaction: string | null }[]; source: string | null };
  conditions: { id: string; name: string; details: string | null; source: string }[];
  /** Typed in by hand with no count. Ones with a count are supplies. */
  medicines: { id: string; name: string; details: string | null; source: string }[];
  upcoming: CalendarItem[];
  supplies: { id: string; kind: string; name: string; directions: string | null; runsOutOn: string | null; expiresOn: string | null; paused: boolean; canOrder: boolean; canRepeat: boolean; order: { taskId: string | null; comingAt: string | null; repeat: { limit: string; nextOn: string } | null; setUpId: string | null; priceToday: number } }[];
  documents: { id: string; title: string; contentType: string; channel: string; date: string; status: string; group: RecordGroup | null; groupLabel: string | null }[] | null;
  coverage: { id: string; insurer: string; plan: string | null; numberEnd: string; validUntil: string | null } | null;
  access: { title: string; points: string[] };
  counts: Record<RecordView, number>;
  canEdit: boolean;
  canRequest: boolean;
};

export type InboxState = 'reading' | 'problem' | 'owner' | 'review' | 'filed';
export type InboxSummary = {
  /** What it mostly is, once read. */
  group: RecordGroup | null;
  groupLabel: string | null;
  id: string;
  personId: string | null;
  title: string;
  contentType: string;
  channel: string;
  state: InboxState;
  note: string | null;
  documentDate: string | null;
  addedOn: string;
  found: number;
  recommended: number;
};
export type Finding = {
  id: string;
  kind: string;
  label: string;
  date: string | null;
  time: string | null;
  end_time: string | null;
  place: string | null;
  details: string | null;
  due_within_days: number | null;
  quote: string;
  /** The same words in English, when the document is in another language. */
  quoteEnglish: string | null;
  page: number;
  confidence: number;
  flags: string[];
  status: 'pending' | 'approved' | 'rejected';
  eventId: string | null;
};
export type InboxDetail = InboxSummary & {
  file: string | null;
  findings: Finding[];
  owners: { id: string; name: string; label: string }[];
  canMove: boolean;
  language: string;
  translation: { original: string; english: string }[] | null;
  translationChecked: boolean;
};

export type RecordGroup = 'vaccinations' | 'visits' | 'results' | 'medicines' | 'other';
export type RecordView = 'all' | RecordGroup;
export type RecordSince = '3m' | '1y' | 'all';
export type Facet = { code: string; name: string; count: number };
export type RecordItem = {
  group: RecordGroup;
  id: string; kind: string; kindName: string; label: string; date: string | null; upcoming: boolean;
  place: string | null; details: string | null;
  field: { code: string; name: string } | null; resultType: { code: string; name: string } | null;
  source: { documentId: string; title: string } | null; sourceLabel: string; edited: boolean; canRemove: boolean;
};
export type RecordsPage = {
  person: { id: string; name: string };
  view: RecordView; since: RecordSince; field: string | null; type: string | null;
  fields: Facet[]; resultTypes: Facet[]; items: RecordItem[]; canAdd: boolean;
};

export type ChatSource = {
  type: 'fact' | 'event' | 'document' | 'supply' | 'person' | 'guidance' | 'passage'; id: string; personId: string | null;
  label: string; quote: string; documentId?: string | null;
};
export type ChatMessage = {
  id: string; role: 'user' | 'assistant'; text: string; at: string;
  kind: 'answer' | 'not_in_record' | 'medical' | 'emergency' | 'cannot_do' | null;
  referTo: 'doctor' | 'pharmacist' | null;
  sources: ChatSource[];
  open: ChatSource | { type: 'week' | 'add' } | null;
};
/** `notice`: shown above the chat in the public demo. */
export type ChatThread = { threadId: string | null; messages: ChatMessage[]; notice?: string | null };
export type HandlingItem = {
  id: string; group: 'needs_you' | 'in_progress' | 'watching'; title: string; note: string; personId: string | null; href: string;
};

// Milestone 5: what Usra is doing, and the steps that need an OK.
export type TaskGroup = 'needs_you' | 'in_progress' | 'later' | 'stopped' | 'done';
export type TaskSummary = {
  id: string; kind: 'booking' | 'share' | 'call' | 'order' | 'change' | 'cancel' | 'preapproval' | 'repeat'; title: string; personId: string; personName: string;
  group: TaskGroup; note: string; channel: string; counterparty: string | null; question: string | null; updatedAt: string;
};
export type Delivery = {
  id: string; personId: string; personName: string; title: string; from: string; orderRef: string | null; to: string | null;
  window: string; status: 'ordered' | 'packed' | 'on_the_way' | 'delivered' | 'problem'; statusText: string;
  steps: { id: string; done: boolean }[];
};
export type Slot = { id: string; startsAt: string; endsAt: string; clash: string | null };
export type BookingOption = {
  counterpartyId: string; name: string; area: string | null; travelMinutes: number | null;
  network: { status: 'listed' | 'not_listed' | 'unknown'; text: string }; slots: Slot[]; best: Slot | null; why: string;
};
export type TaskAction = {
  id: string; kind: 'book' | 'send_card' | 'call' | 'order' | 'change' | 'cancel' | 'preapproval' | 'repeat';
  state: 'awaiting_approval' | 'approved' | 'waiting_reply' | 'needs_family' | 'confirmed' | 'declined' | 'stopped' | 'failed';
  channel: string; counterparty: string; purpose: string; discloses: string[]; payloadSha256: string;
  startsAt: string | null; scheduledFor: string | null; snoozed: boolean; notSentToClinic: string;
  result: { reference: string | null; eventId: string | null; offers: string[] | null; problem: string | null; deliveryFrom: string | null; validUntil: string | null; yourPart: string | null; nextOn: string | null };
  /** AP8 and IC5 */
  price: string | null; priceLimit: string | null; letter: string | null; automatic: boolean;
  /** AP6: what the clinic changed since the last yes. */
  changes: { what: string; was: string; now: string }[] | null;
  /** BK5: the booking as it is now. MS4: the medicine and the pack. */
  from: string | null; item: string | null; pack: string | null;
};
/** AP9 */
export type TaskNews = { taskId: string; kind: 'finished' | 'stuck'; title: string; personId: string; personName: string; note: string; group: TaskGroup };
export type TaskDetail = TaskSummary & {
  need: string | null; dueBy: string | null; sourceEventId: string | null; canRequest: boolean; canApprove: boolean;
  options: { options: BookingOption[]; dueBy: string; insurer: string | null } | null;
  movingFrom: string | null;
  /** IC5: documents that could be sent when the insurer asks for a letter. */
  letters: { id: string; title: string; mentions: boolean }[] | null;
  /** OP1 */
  help: { askedAt: string; started: boolean } | null; canAskHelp: boolean;
  action: TaskAction | null;
  exchange: { direction: 'out' | 'in' | 'note'; text: string; at: string; channel: string; with: string }[];
  decisions: { decision: 'approved' | 'declined'; by: string; at: string }[];
};

// Milestone 6: vaccines by age, boosters and check-ups, from published guidance.
export type PreventionStatus = 'due' | 'soon' | 'later' | 'done' | 'upcoming' | 'no_record';
export type PreventionItem = {
  ruleId: string; code: string; kind: 'vaccine' | 'booster' | 'check_up'; title: string; description: string;
  source: { name: string; url: string }; demo: boolean;
  status: PreventionStatus; dueOn: string | null; overdue: boolean; ages: string;
  last: { factId: string; date: string; label: string } | null;
  reminder: { id: string; status: 'scheduled' | 'sent' | 'acknowledged' | 'cancelled'; remindAt: string } | null;
};
export type PreventionPage = { person: { id: string; name: string }; demo: boolean; canAct: boolean; items: PreventionItem[] };

// Sharing and privacy (PR2-PR4, PR7, PR10).
export type AccessPart = 'record' | 'documents' | 'manage' | 'arrange' | 'approve';
export type AccessPage = {
  person: { id: string; name: string; relation: Relation };
  members: { userId: string; name: string; startedPlan: boolean; you: boolean; since: string | null; parts: AccessPart[] }[];
};
export type SharesPage = {
  person: { id: string; name: string };
  documents: { id: string; title: string; date: string }[];
  shares: { id: string; recipient: string | null; createdAt: string; expiresAt: string; documents: string[]; summary: boolean; lastOpened: string | null }[];
};
export type ActivityPage = {
  person: { id: string; name: string };
  items: { id: string; at: string; who: string; text: string; about: string | null; shared: string[] }[];
};

/** RM2, MS2, MS3, IC2: what is coming up that is easy to miss. */
export type Reminder = {
  kind: 'appointment' | 'refill' | 'expiry' | 'renewal'; sourceId: string; personId: string; title: string;
  dueOn: string; time: string | null; laterOn: string | null; canOrder?: boolean;
};

/** One visit, with what belongs to it: what to bring, questions, a pass for a helper, and the booking. */
export type EventDetail = {
  id: string; personId: string; kind: string; title: string; notes: string | null; place: string | null;
  date: string; time: string | null; endTime: string | null; repeats: string | null; status: string;
  source: { documentId: string; title: string | null } | null; canEdit: boolean;
  past: boolean;
  booking: { clinic: string; reference: string | null; canMove: boolean; canCancel: boolean; openTask: { id: string; kind: 'change' | 'cancel' } | null } | null;
  bring: { text: string; from: string; documentId: string | null }[];
  questions: { id: string; text: string; asked: boolean }[];
  canPass: boolean;
  passes: { id: string; helper: string; bring: string | null; note: string | null; lastOpened: string | null }[];
};
export type SummaryPage = {
  person: { id: string; name: string; born: string | null };
  sections: { title: string; items: { title: string; note: string | null }[]; empty: string }[];
};
export type FollowUps = {
  canAsk: boolean; items: { eventId: string; title: string; dueOn: string; state: 'ready' | 'asked' | 'later' | 'done'; taskId: string | null }[];
};
export type HandledLine = { id: string; at: string; title: string; note: string; by: string; taskId: string | null };
export type HandledPage = { person: { id: string; name: string }; helpers: string[]; underWay: HandledLine[]; done: HandledLine[] };

/** IN10 */
export type VoiceInfo = {
  canRecord: boolean; maxSeconds: number; maxCharacters: number; notice: string | null; samples: { id: string; label: string; text: string }[];
};

export type FormsPage = {
  person: { id: string; name: string }; templates: { id: string; title: string; from: string }[];
  forms: { id: string; title: string; from: string; at: string; gaps: number; checked: boolean }[];
};
export type FilledForm = {
  id: string; personId: string; personName: string; title: string; from: string; checked: boolean; gaps: number; print: string;
  sections: { title: string; fields: { key: string; label: string; long: boolean; value: string; source: { text: string; documentId: string | null } | null; hint: string }[] }[];
};

/** OP1, OP2 */
export type OpsItem = { id: string; title: string; personName: string; note: string | null; askedAt: string; mine: boolean; claimed: boolean };
export type OpsTask = {
  id: string; title: string; kind: string; need: string | null; personName: string; note: string | null; askedAt: string;
  state: string | null; problem: string | null; clinic: string | null; discloses: string[]; canPropose: boolean;
  exchange: { direction: 'out' | 'in' | 'note'; text: string; at: string }[];
  times: { slotId: string; clinic: string; startsAt: string }[];
  private: { until: string; dateOfBirth: string | null; insurer: string | null; memberNumber: string | null } | null;
};
