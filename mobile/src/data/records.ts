import type { Href } from 'expo-router';

import { pendingDecisions } from '@/data/decisions';
import { itemsFor, todayIndex, week, type Approvals, type DayItem, type PersonId } from '@/data/demo';

/** Null means nobody has recorded it, which is not the same as having no allergies. */
export type Allergies = { text: string; source: string } | null;

export type PersonRecord = {
  fullName: string;
  role: string;
  conditions?: { text: string; source: string };
  /** Filed before this week, so they are not in the Inbox. */
  olderDocuments: { title: string; when: string }[];
  insuranceNumber: string;
  /** Who can see this record and who decides. */
  access: { title: string; points: string[] };
};

export const startingAllergies: Record<PersonId, Allergies> = {
  sara: { text: 'Penicillin', source: 'You added this' },
  omar: { text: 'None known', source: 'You added this' },
  mama: null,
};

export const records: Record<PersonId, PersonRecord> = {
  sara: {
    fullName: 'Sara A.', role: 'You',
    olderDocuments: [{ title: 'Eye test', when: 'March 2026' }, { title: 'Annual check-up results', when: 'March 2026' }],
    insuranceNumber: 'DHP 4471 0932 18',
    access: { title: 'Who can see this', points: ['Only you can see your record.', 'Usra asks before sharing any of it.'] },
  },
  omar: {
    fullName: 'Omar S.', role: 'Your son, 6',
    olderDocuments: [],
    insuranceNumber: 'DHP 4471 0932 20',
    access: { title: 'Who can see this', points: ["You manage Omar's record because he is a child.", 'Usra asks you before sharing any of it.'] },
  },
  mama: {
    fullName: 'Huda A.', role: 'Your mother',
    conditions: { text: 'High blood pressure', source: 'From her discharge letter' },
    olderDocuments: [{ title: 'Eye clinic letter', when: 'November 2026' }, { title: 'Prescription', when: 'October 2026' }, { title: 'Audiology letter', when: 'June 2026' }],
    insuranceNumber: 'DHP 3310 5521 07',
    access: {
      title: 'What Mama shares with you',
      points: ['Her appointments, medicines and documents.', 'Usra can call clinics for her. She agreed in October.', 'Mama decides what you see, and can change it any time.'],
    },
  },
};

/** Demo times are written without am or pm; nothing in the demo is booked from 7 pm to 7 am. */
function clock(time: string) {
  const hour = Number(time.split(':')[0]);
  return `${time}\u00a0${hour >= 7 && hour < 12 ? 'am' : 'pm'}`;
}

const whenLabel = (item: DayItem, day: number) =>
  `${day === todayIndex ? 'Today' : `${week[day].short} ${week[day].date} Dec`}, ${item.id === 'delivery' ? '2 to 4\u00a0pm' : clock(item.time)}`;

export type Upcoming = { id: string; title: string; when: string; place: string; item: DayItem };

/** Visits, calls and deliveries still to come. Open decisions are shown separately. */
export function upcomingFor(who: PersonId, approvals: Approvals): Upcoming[] {
  return week.flatMap((_, day) =>
    day < todayIndex
      ? []
      : itemsFor(day, who, approvals)
          .filter((item) => !item.done && item.id !== 'lenses' && item.id !== 'dental')
          .filter((item) => !(item.id === 'hearing' && approvals.hearingCallStopped))
          .map((item) => ({ id: item.id, title: item.title, when: whenLabel(item, day), place: item.meta.split(' · ')[1], item })),
  );
}

export type Supply = { name: string; from: string; status: string; href?: Href };

export function suppliesFor(who: PersonId, approvals: Approvals): Supply[] {
  if (who === 'sara') {
    const status = { waiting: 'Reorder needs your OK', sent: 'Waiting for the insurer', declined: 'Reorder stopped by you' }[approvals.insuranceCard];
    return [{ name: 'Monthly contact lenses', from: 'Corniche Optics', status, href: '/task/lenses' }];
  }
  if (who === 'mama') {
    return [
      { name: 'Amlodipine 5 mg', from: 'Wellcare Pharmacy', status: 'Arrives today, 2 to 4 pm' },
      { name: 'Hearing aids', from: 'Pearl Hearing Care', status: approvals.hearingCallStopped ? 'Service due, call stopped by you' : 'Service due, Usra calls at 11:00', href: '/task/hearing' },
    ];
  }
  return [];
}

/** One line for the Family list: what needs a decision, otherwise what comes next. */
export function summaryFor(who: PersonId, approvals: Approvals) {
  const decision = pendingDecisions(approvals).find((d) => d.who === who);
  if (decision) return { needsOk: true, text: decision.topic };
  const next = upcomingFor(who, approvals)[0];
  return { needsOk: false, text: next ? `${next.title} · ${next.when}` : 'Nothing planned this week' };
}
