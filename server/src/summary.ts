// PR8: one page about a person for a doctor. Everything on it is already in the record and is shown as
// it was written there. No model is used, and nothing is explained, ranked or left out as unimportant.
import { longDate } from './dates.ts';

type Dated = { label: string; date: string | null; place?: string | null; details?: string | null };
export type HealthSummary = {
  allergies: { name: string; reaction: string | null }[]; no_known_allergies: boolean;
  conditions: { name: string; details: string | null }[]; medicines: { name: string; directions: string | null }[];
  vaccinations: Dated[]; visits: Dated[]; results: Dated[];
};
export type SummarySection = { title: string; items: { title: string; note: string | null }[]; empty: string };

const dated = (d: Dated) => ({ title: d.label, note: [d.date ? longDate(d.date) : 'No date', d.place, d.details].filter(Boolean).join(' · ') });

/** In the order a doctor asks. "Nothing recorded" is never written as "none". */
export function summarySections(s: HealthSummary): SummarySection[] {
  return [
    { title: 'Allergies', items: s.allergies.map((a) => ({ title: a.name, note: a.reaction })), empty: s.no_known_allergies ? 'No known allergies, as the family recorded it.' : 'Not recorded. Please ask.' },
    { title: 'Ongoing conditions', items: s.conditions.map((c) => ({ title: c.name, note: c.details })), empty: 'None recorded.' },
    { title: 'Medicines', items: s.medicines.map((m) => ({ title: m.name, note: m.directions })), empty: 'None recorded.' },
    { title: 'Latest visits', items: s.visits.map(dated), empty: 'None recorded.' },
    { title: 'Latest results, as written', items: s.results.map(dated), empty: 'None recorded.' },
    { title: 'Vaccinations', items: s.vaccinations.map(dated), empty: 'None recorded.' },
  ];
}
