
import type { DayItem, PersonId } from '@/data/demo';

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

export type Upcoming = { id: string; title: string; when: string; place: string; item: DayItem };

/** Visits, calls and deliveries still to come. Open decisions are shown separately. */
