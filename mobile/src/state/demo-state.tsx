import { createContext, use, useState, type ReactNode } from 'react';

import { todayIndex, type Approvals, type DentistId, type Filter, type PersonId } from '@/data/demo';
import { startingDocuments, type InboxDocument, type Owner, type PickedFile } from '@/data/documents';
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
  addDocument: (document: Omit<InboxDocument, 'id' | 'when' | 'addedByUser'>) => void;
  fileDocument: (id: string, owner: Owner) => void;
  removeDocument: (id: string) => void;
  allergies: Record<PersonId, Allergies>;
  setAllergies: (who: PersonId, allergies: Allergies) => void;
  pickedFile: PickedFile | null;
  setPickedFile: (file: PickedFile) => void;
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
  const [documents, setDocuments] = useState(startingDocuments);
  const [allergies, setAllergies] = useState(startingAllergies);
  const [pickedFile, setPickedFile] = useState<PickedFile | null>(null);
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
        addDocument: (document) =>
          setDocuments((all) => [{ ...document, id: `added-${Date.now()}`, when: 'Today', addedByUser: true }, ...all]),
        fileDocument: (id, owner) => setDocuments((all) => all.map((d) => (d.id === id ? { ...d, owner } : d))),
        removeDocument: (id) => setDocuments((all) => all.filter((d) => d.id !== id)),
        allergies,
        setAllergies: (who, value) => setAllergies((all) => ({ ...all, [who]: value })),
        pickedFile, setPickedFile,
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
