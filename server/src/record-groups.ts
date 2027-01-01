// The kinds of thing a record holds, in the few groups a family thinks in. A vaccination is one that was
// given; a booked vaccine visit is an appointment until then.
export const recordGroups = {
  vaccinations: ['immunisation_record'],
  visits: ['appointment', 'visit', 'check_up', 'referral'],
  results: ['test_result'],
  medicines: ['medication', 'prescription_optical'],
  other: ['instruction', 'contact', 'condition', 'observation', 'order', 'coverage', 'renewal'],
} satisfies Record<string, string[]>;
export type RecordGroup = keyof typeof recordGroups;

const entries = Object.entries(recordGroups) as [RecordGroup, string[]][];
export const groupOf = (kind: string): RecordGroup => entries.find(([, kinds]) => kinds.includes(kind))?.[0] ?? 'other';

/** What a document mostly is, from what was found in it. A lab report that names a visit is still results. */
export function documentGroup(kinds: string[] | null): RecordGroup | null {
  if (!kinds?.length) return null;
  for (const kind of ['immunisation_record', 'appointment', 'test_result', 'medication', 'prescription_optical', 'visit', 'check_up', 'referral'])
    if (kinds.includes(kind)) return groupOf(kind);
  return 'other';
}

const labels: Record<RecordGroup, string> = { vaccinations: 'Vaccination', visits: 'Appointment', results: 'Results', medicines: 'Medicine', other: 'Other' };

/** The word shown on a document. A visit that already happened is not called an appointment. */
export function documentLabel(kinds: string[] | null): string | null {
  const group = documentGroup(kinds);
  if (!group) return null;
  return group === 'visits' && !kinds!.includes('appointment') ? 'Visit' : labels[group];
}

/** For a query on inbox_items i: the kinds found in it, without those a person turned down. */
export const foundKinds = `(SELECT array_agg(DISTINCT e.kind) FROM usra.extracted_items e WHERE e.inbox_item_id = i.id AND e.review_status <> 'rejected') AS found_kinds`;
