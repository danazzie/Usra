import type { ArtId, PersonId } from '@/data/demo';

/** Who a document is filed to. */
export type Owner = PersonId | 'family';
export type SampleId = 'eyesight' | 'pharmacy';

export type PaperLine = { text: string; marked?: boolean };
export type Paper = { heading: string; lines: PaperLine[] };

export type InboxDocument = {
  id: string;
  title: string;
  source: 'Photo' | 'Screenshot' | 'PDF';
  when: string;
  /** Nobody yet means Usra has asked and is waiting for an answer. */
  owner: Owner | null;
  art?: ArtId;
  /** What Usra took from it, in one line. */
  found?: string;
  paper?: Paper;
  /** A picture the user picked. Only ever held in memory on this device. */
  imageUri?: string;
  sample?: SampleId;
  /** The user agreed to put it in the calendar. */
  onCalendar?: boolean;
  addedByUser?: boolean;
};

/** A file the user has picked but not filed yet. */
export type PickedFile = { source: 'Photo' | 'PDF'; name: string; imageUri?: string };

export const visitSummaryPaper: Paper = {
  heading: 'Visit summary · Al Nakheel Paediatrics · 9 Dec',
  lines: [
    { text: 'Patient: Omar S., 6 years. Routine check-up.' },
    { text: 'Plan: Dental check-up advised within 4 weeks.', marked: true },
    { text: 'Next routine visit in 12 months.' },
    { text: 'Dr. Rana Haddad' },
  ],
};

export const startingDocuments: InboxDocument[] = [
  {
    id: 'renewal', title: 'Insurance renewal letter', source: 'Photo', when: 'Saturday', owner: null, art: 'letter',
    found: 'Your policy renews on 1 February 2027.',
    paper: {
      heading: 'Renewal notice · Doha Health Plan',
      lines: [
        { text: 'Dear Sara A.,' },
        { text: 'Your policy renews on 1 February 2027.', marked: true },
        { text: 'Please check that your details are still correct.' },
      ],
    },
  },
  {
    id: 'visit-summary', title: 'Visit summary, Al Nakheel Paediatrics', source: 'PDF', when: 'Sunday', owner: 'omar', art: 'clinic',
    found: 'Dental check-up advised within 4 weeks.', paper: visitSummaryPaper,
  },
  { id: 'vaccination', title: 'Vaccination card', source: 'Photo', when: 'Sunday', owner: 'omar', art: 'letter' },
];

export type Sample = {
  button: string;
  title: string;
  source: InboxDocument['source'];
  owner: PersonId;
  art: ArtId;
  found: string;
  paper: Paper;
  facts: [label: string, value: string][];
  /** Why the result matters, shown above the buttons. */
  result: string;
  /** Missing when there is nothing new to put in the calendar. */
  calendarButton?: string;
};

/** Documents for the demo. The real Document agent will replace what is written here. */
export const samples: Record<SampleId, Sample> = {
  eyesight: {
    button: "Omar's eyesight check letter", title: 'Eyesight check letter', source: 'Photo', owner: 'omar', art: 'letter',
    found: 'Eyesight check on Wednesday 16 December at 3:30 pm.',
    paper: {
      heading: 'Appointment letter · Al Wakra Health Centre',
      lines: [
        { text: "Omar S. is invited to a children's eyesight check." },
        { text: 'Wednesday 16 December, 3:30 pm', marked: true },
        { text: 'Clinic 4, Al Wakra Health Centre', marked: true },
        { text: 'Please bring his health card.', marked: true },
      ],
    },
    facts: [['What', 'Eyesight check'], ['When', 'Wed 16 Dec, 3:30 pm'], ['Where', 'Clinic 4, Al Wakra Health Centre'], ['Bring', 'Health card']],
    result: "You're free then. Usra can remind you the evening before.",
    calendarButton: 'Add to Wednesday',
  },
  pharmacy: {
    button: "Mama's pharmacy order", title: 'Wellcare order #48213', source: 'Screenshot', owner: 'mama', art: 'bag',
    found: 'Delivery today, 2 to 4 pm.',
    paper: {
      heading: 'Order confirmation · Wellcare Pharmacy',
      lines: [
        { text: 'Order #48213', marked: true },
        { text: 'Amlodipine 5 mg, 30 tablets', marked: true },
        { text: 'Delivery today, 2 to 4 pm', marked: true },
        { text: 'Thank you for your order.' },
      ],
    },
    facts: [['Order', '#48213'], ['Items', 'Amlodipine 5 mg, 30 tablets'], ['Delivery', 'Today, 2 to 4 pm']],
    result: "This matches the delivery already on Mama's day, so nothing is added twice.",
  },
};

export const countQuestions = (documents: InboxDocument[]) => documents.filter((d) => d.owner === null).length;
