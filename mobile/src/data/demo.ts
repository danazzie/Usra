/** Demo data from the prototype. The family, providers and insurer are fictional. */
export type PersonId = 'sara' | 'omar' | 'mama';
export type Filter = PersonId | 'all';
export type ArtId = 'bag' | 'clinic' | 'ear' | 'lens' | 'letter' | 'pills' | 'tooth';

export type Status =
  | { kind: 'done'; text: string }
  | { kind: 'live'; text: string }
  | { kind: 'waiting'; text: string }
  | { kind: 'call'; text: string }
  | { kind: 'needsOk' }
  | { kind: 'text'; text: string };

export type DayItem = {
  id: string;
  time: string;
  who: PersonId;
  art: ArtId;
  meta: string;
  title: string;
  done?: boolean;
  /** Height of the coloured pill, which hints at how long the item takes. */
  pillHeight?: number;
  status?: Status[];
  /** Short version for the Briefing. Only upcoming items have one. */
  brief?: { when: string; text: string };
  /** Screen that opens when the item is tapped. */
  href?: '/task/lenses' | '/task/hearing' | '/booking';
};

export type Day = { short: string; long: string; date: number; items: DayItem[] };

export const people: Record<PersonId, { name: string }> = {
  sara: { name: 'Sara' },
  omar: { name: 'Omar' },
  mama: { name: 'Mama' },
};
export const personIds: PersonId[] = ['sara', 'omar', 'mama'];

export const userName = 'Sara';
export const monthName = 'December';
export const todayIndex = 1;

export const week: Day[] = [
  {
    short: 'Sun', long: 'Sunday', date: 13,
    items: [
      { id: 'vaccination', time: '7:40p', who: 'omar', art: 'letter', meta: 'Omar · from a photo you shared', title: 'Vaccination card filed', done: true },
    ],
  },
  {
    short: 'Mon', long: 'Monday', date: 14,
    items: [
      { id: 'tablets', time: '8:10', who: 'mama', art: 'pills', meta: 'Mama · monthly refill you approved', title: 'Blood pressure tablets reordered', done: true, status: [{ kind: 'done', text: 'Done by Usra' }] },
      { id: 'lenses', href: '/task/lenses', time: '9:30', who: 'sara', art: 'lens', pillHeight: 92, meta: 'Sara · Corniche Optics', title: 'Contact lenses with insurance pre-approval', status: [{ kind: 'live', text: 'Usra is on WhatsApp' }, { kind: 'needsOk' }] },
      { id: 'hearing', brief: { when: '11:00', text: "Usra calls Mama's hearing clinic" }, href: '/task/hearing', time: '11:00', who: 'mama', art: 'ear', pillHeight: 60, meta: 'Mama · Pearl Hearing Care', title: 'Hearing aid service', status: [{ kind: 'call', text: 'Usra calls the clinic at 11:00' }] },
      { id: 'delivery', brief: { when: '2–4 pm', text: "Mama's pharmacy delivery" }, time: '2:00', who: 'mama', art: 'bag', pillHeight: 104, meta: 'Mama · Wellcare Pharmacy', title: "Pharmacy delivery at Mama's", status: [{ kind: 'text', text: 'Arrives 2 to 4 pm' }] },
      { id: 'dental', href: '/booking', time: 'Any time', who: 'omar', art: 'tooth', meta: 'Omar · from his visit summary', title: 'Book a dental check-up', status: [{ kind: 'needsOk' }, { kind: 'text', text: 'Due by 6 Jan' }] },
    ],
  },
  { short: 'Tue', long: 'Tuesday', date: 15, items: [] },
  { short: 'Wed', long: 'Wednesday', date: 16, items: [] },
  {
    short: 'Thu', long: 'Thursday', date: 17,
    items: [
      { id: 'annual', time: '10:00', who: 'sara', art: 'clinic', pillHeight: 80, meta: 'Sara · Al Wakra Health Centre', title: 'Annual check-up', status: [{ kind: 'text', text: 'Usra will remind you the evening before' }] },
    ],
  },
  { short: 'Fri', long: 'Friday', date: 18, items: [] },
  {
    short: 'Sat', long: 'Saturday', date: 19,
    items: [
      { id: 'eye', time: '9:30', who: 'mama', art: 'clinic', pillHeight: 70, meta: 'Mama · Doha Eye Clinic', title: 'Eye clinic follow-up', status: [{ kind: 'done', text: 'Time confirmed' }] },
    ],
  },
];

export type DentistId = 'pearl' | 'westbay' | 'sadd';

export type Dentist = {
  name: string;
  specialty: string;
  distance: string;
  /** Index into `week`. */
  day: number;
  time: string;
  ends: string;
  note: string;
  network: { tone: 'ok' | 'wait'; text: string };
  reference: string;
};

export const dentistIds: DentistId[] = ['pearl', 'westbay', 'sadd'];
export const dentists: Record<DentistId, Dentist> = {
  pearl: { name: 'Pearl Kids Dental', specialty: "Children's dentistry", distance: '12 min from home', day: 2, time: '4:30 pm', ends: '5:15 pm', note: "After school pickup. You're free.", network: { tone: 'ok', text: "In your plan's network" }, reference: 'PKD-20417' },
  westbay: { name: 'West Bay Family Dental', specialty: 'Family dentistry', distance: '25 min from home', day: 3, time: '5:00 pm', ends: '5:45 pm', note: "Clashes with Omar's swimming.", network: { tone: 'wait', text: 'Network status unclear' }, reference: 'WBF-11382' },
  sadd: { name: 'Al Sadd Smile Clinic', specialty: "Children's dentistry", distance: '18 min from home', day: 6, time: '10:00 am', ends: '10:45 am', note: 'Weekend slot. Free in your calendar.', network: { tone: 'wait', text: 'Not listed in network' }, reference: 'ASC-30956' },
};

/** What the user has approved, declined or stopped so far. */
export type Approvals = {
  insuranceCard: 'waiting' | 'sent' | 'declined';
  dentist: DentistId;
  dentalBooked: boolean;
  hearingCallStopped: boolean;
  /** Who the eyesight check was added to the calendar for, if anyone. */
  eyesightFor: PersonId | null;
  /** The pharmacy screenshot was filed and matches today's delivery. */
  deliveryMatched: boolean;
  documentsAdded: number;
};

function applyApprovals(day: number, approvals: Approvals): DayItem[] {
  let items = week[day].items;
  const setStatus = (id: string, status: Status) => {
    items = items.map((item) => (item.id === id ? { ...item, status: [status], brief: undefined } : item));
  };
  if (approvals.insuranceCard === 'sent') setStatus('lenses', { kind: 'waiting', text: 'Waiting for the insurer' });
  if (approvals.insuranceCard === 'declined') setStatus('lenses', { kind: 'text', text: 'You said no. Nothing was sent.' });
  if (approvals.hearingCallStopped) setStatus('hearing', { kind: 'text', text: 'You stopped this call' });
  if (approvals.deliveryMatched) {
    items = items.map((item) =>
      item.id === 'delivery' ? { ...item, status: [{ kind: 'text', text: 'Arrives 2 to 4 pm · Order #48213' }] } : item,
    );
  }
  if (approvals.eyesightFor && day === 3) {
    const who = approvals.eyesightFor;
    items = [
      ...items,
      { id: 'eyesight', time: '3:30', who, art: 'clinic', pillHeight: 70, meta: `${people[who].name} · Al Wakra Health Centre`, title: 'Eyesight check', status: [{ kind: 'done', text: 'From your letter' }, { kind: 'text', text: 'Bring the health card' }] },
    ];
  }
  if (approvals.dentalBooked) {
    items = items.filter((item) => item.id !== 'dental');
    const dentist = dentists[approvals.dentist];
    if (dentist.day === day) {
      items = [
        ...items,
        { id: 'dental-visit', time: dentist.time.split(' ')[0], who: 'omar', art: 'tooth', pillHeight: 70, meta: `Omar · ${dentist.name}`, title: 'Dental check-up', status: [{ kind: 'done', text: 'Booked by Usra' }] },
      ];
    }
  }
  return items;
}

export const itemsFor = (day: number, filter: Filter, approvals: Approvals) =>
  applyApprovals(day, approvals).filter((item) => filter === 'all' || item.who === filter);

export const needsOk = (item: DayItem) => !!item.status?.some((s) => s.kind === 'needsOk');

/** What is still coming up today, in a few words each. */
export const comingUpToday = (approvals: Approvals) =>
  itemsFor(todayIndex, 'all', approvals).flatMap((item) => (item.brief ? [{ id: item.id, href: item.href, ...item.brief }] : []));

export const countDoneToday = (approvals: Approvals) =>
  week[todayIndex].items.filter((item) => item.done).length +
  (approvals.insuranceCard === 'sent' ? 1 : 0) +
  (approvals.dentalBooked ? 1 : 0) +
  approvals.documentsAdded;

export const countNeedsOk = (approvals: Approvals) => itemsFor(todayIndex, 'all', approvals).filter(needsOk).length;
