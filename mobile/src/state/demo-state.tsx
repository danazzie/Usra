import { createContext, use, useState, type ReactNode } from 'react';

import { todayIndex, type Approvals, type DentistId, type Filter, type PersonId } from '@/data/demo';
import type { InboxDocument } from '@/data/documents';
import { startingAllergies, type Allergies } from '@/data/records';

type Decisions = Omit<Approvals, 'eyesightFor' | 'deliveryMatched' | 'documentsAdded'>;

type DemoState = {
  approvals: Approvals;
  answerInsuranceCard: (answer: Approvals['insuranceCard']) => void;
  setHearingCallStopped: (stopped: boolean) => void;
  pickDentist: (id: DentistId) => void;
  bookDentist: () => void;
  /** Newest first. */
  documents: InboxDocument[];
  allergies: Record<PersonId, Allergies>;
  setAllergies: (who: PersonId, allergies: Allergies) => void;
  day: number;
  setDay: (day: number) => void;
  filter: Filter;
  setFilter: (filter: Filter) => void;
};

const DemoContext = createContext<DemoState | null>(null);

/** What the Inbox changes elsewhere. Worked out from the documents, so removing one undoes it. */
function fromDocuments(documents: InboxDocument[]) {
  const eyesight = documents.find((d) => d.sample === 'eyesight' && d.onCalendar)?.owner;
  return {
    eyesightFor: eyesight && eyesight !== 'family' ? eyesight : null,
    deliveryMatched: documents.some((d) => d.sample === 'pharmacy'),
    documentsAdded: documents.filter((d) => d.addedByUser).length,
  };
}

/** Keeps the demo's choices and documents in memory. Restarting the app resets them. */
export function DemoProvider({ children }: { children: ReactNode }) {
  const [decisions, setDecisions] = useState<Decisions>({
    insuranceCard: 'waiting',
    dentist: 'pearl',
    dentalBooked: false,
    hearingCallStopped: false,
  });
  // Documents now live on the server (Inbox). The Usra tab still reads this until milestone 4.
  const documents: InboxDocument[] = [];
  const [allergies, setAllergies] = useState(startingAllergies);
  const [day, setDay] = useState(todayIndex);
  const [filter, setFilter] = useState<Filter>('all');

  return (
    <DemoContext
      value={{
        approvals: { ...decisions, ...fromDocuments(documents) },
        answerInsuranceCard: (insuranceCard) => setDecisions((d) => ({ ...d, insuranceCard })),
        setHearingCallStopped: (hearingCallStopped) => setDecisions((d) => ({ ...d, hearingCallStopped })),
        pickDentist: (dentist) => setDecisions((d) => ({ ...d, dentist })),
        bookDentist: () => setDecisions((d) => ({ ...d, dentalBooked: true })),
        documents,
        allergies,
        setAllergies: (who, value) => setAllergies((all) => ({ ...all, [who]: value })),
        day, setDay, filter, setFilter,
      }}
    >
      {children}
    </DemoContext>
  );
}

export function useDemo() {
  const state = use(DemoContext);
  if (!state) throw new Error('useDemo must be used inside DemoProvider');
  return state;
}
