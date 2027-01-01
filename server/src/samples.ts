import type { Reading } from './agents/reader.ts';
import { demoPhoto } from './demo-photos.ts';

/**
 * Made-up documents for the demo family, added as saved photos (db/seed/photos) so they are
 * read like any upload. `text` is what each photo says; its dates are fixed, in March 2027.
 * No real clinic, person or patient is named.
 */
export type SampleId = 'eyesight' | 'pharmacy' | 'visit_summary' | 'renewal';

export const samples: Record<SampleId, { label: string; filename: string; text: string }> = {
  eyesight: {
    label: "Omar's eyesight check letter",
    filename: 'Eyesight check letter.jpg',
    text: `AL WAKRA FAMILY HEALTH CENTRE (DEMO)
Children's Eye Clinic

Date: 3 January 2027

Dear parent or guardian,

Omar S. (age 6) is invited to a children's eyesight check.

Appointment: Wednesday 17 March 2027, 3:30 pm
Place: Clinic 4, Al Wakra Family Health Centre

Please bring his health card and any glasses he already uses.
If you cannot come, call the clinic to change the time.

Children's Eye Clinic team`,
  },
  pharmacy: {
    label: "Mama's pharmacy order",
    filename: 'Wellcare order.jpg',
    text: `WELLCARE PHARMACY (DEMO) - Repeat order

Order #48213
Placed: 3 January 2027
Customer: Huda A.

Items:
  Amlodipine 5 mg tablets x 30
  Directions on the label: one tablet every morning

Next delivery: Thursday 25 March 2027, between 2 pm and 4 pm
Address: on file

Thank you for your order.`,
  },
  visit_summary: {
    label: "Omar's visit summary",
    filename: 'Visit summary.jpg',
    text: `AL NAKHEEL PAEDIATRICS (DEMO) - Visit summary

Patient: Omar S.   Age: 6 years
Date of visit: 29 December 2026
Seen by: Dr. Rana Haddad

Reason for visit: routine check-up.
Weight and height recorded. Vaccinations up to date as shown on his card.

Plan:
- Dental check-up advised within 3 months.
- Next routine visit in 12 months.

Dr. Rana Haddad`,
  },
  renewal: {
    label: 'Insurance renewal letter',
    filename: 'Renewal letter.jpg',
    text: `DOHA HEALTH PLUS (DEMO INSURER)
Renewal notice

3 January 2027

Dear Sara A.,

Your family health policy DHP-FAM-20419 renews on 31 March 2027.
Please check that the details of everyone on the policy are still correct.
If nothing has changed, you don't need to do anything.

Customer care, Doha Health Plus`,
  },
};

/** What each sample says, written by hand: shown where documents are not sent to Claude (the public demo). */
type Found = Pick<Reading['items'][number], 'kind' | 'label' | 'source_quote'> & Partial<Reading['items'][number]>;
export const readings: Record<SampleId, { title: string; who: string; written: string; field: Reading['medical_field']; summary: string; date: string; found: Found[] }> = {
  eyesight: {
    title: 'Eyesight check appointment, Al Wakra Family Health Centre', who: 'Omar', written: 'Omar S.', field: 'ophthalmology',
    summary: 'An invitation for Omar S. to a children’s eyesight check.', date: '2027-01-03',
    found: [
      { kind: 'appointment', label: 'Children’s eyesight check', date: '2027-03-17', time: '15:30', place: 'Clinic 4, Al Wakra Family Health Centre', source_quote: `Appointment: Wednesday 17 March 2027, 3:30 pm` },
      { kind: 'instruction', label: 'What to bring', details: 'His health card and any glasses he already uses.', source_quote: 'Please bring his health card and any glasses he already uses.' },
    ],
  },
  pharmacy: {
    title: 'Repeat order, Wellcare Pharmacy', who: 'Mama', written: 'Huda A.', field: 'cardiology',
    summary: 'A repeat order for Huda A., with its next delivery.', date: '2027-01-03',
    found: [
      { kind: 'order', label: 'Amlodipine 5 mg delivery', date: '2027-03-25', time: '14:00', end_time: '16:00', place: 'Wellcare Pharmacy', details: '30 tablets. Order #48213.', source_quote: `Next delivery: Thursday 25 March 2027, between 2 pm and 4 pm` },
      { kind: 'medication', label: 'Amlodipine 5 mg', details: 'As written on the label: one tablet every morning.', source_quote: 'Directions on the label: one tablet every morning' },
    ],
  },
  visit_summary: {
    title: 'Visit summary, Al Nakheel Paediatrics', who: 'Omar', written: 'Omar S.', field: 'paediatrics',
    summary: 'A summary of a routine check-up for Omar S., with what is advised next.', date: '2026-12-29',
    found: [
      { kind: 'visit', label: 'Routine check-up', date: '2026-12-29', place: 'Al Nakheel Paediatrics', details: 'Seen by Dr. Rana Haddad.', source_quote: 'Reason for visit: routine check-up.' },
      { kind: 'check_up', label: 'Dental check-up', recommended: true, due_within_days: 90, source_quote: 'Dental check-up advised within 3 months.' },
      { kind: 'check_up', label: 'Next routine visit', recommended: true, due_within_days: 365, source_quote: 'Next routine visit in 12 months.' },
    ],
  },
  renewal: {
    title: 'Renewal notice, Doha Health Plus', who: 'Sara', written: 'Sara A.', field: 'general',
    summary: 'The family health policy is coming up for renewal.', date: '2027-01-03',
    found: [
      { kind: 'renewal', label: 'Family health policy renews', date: '2027-03-31', details: 'Policy DHP-FAM-20419.', source_quote: `Your family health policy DHP-FAM-20419 renews on 31 March 2027.` },
      { kind: 'instruction', label: 'Check the family’s details', details: 'If nothing has changed, there is nothing to do.', source_quote: 'Please check that the details of everyone on the policy are still correct.' },
    ],
  },
};

/** The sample's words and its written-down reading, if this file is one of the samples. */
export async function readSample(data: Buffer, people: { id: string; name: string }[]): Promise<{ text: string; reading: Reading } | null> {
  for (const [id, sample] of Object.entries(samples) as [SampleId, (typeof samples)[SampleId]][]) {
    if (!data.equals(await demoPhoto(id))) continue;
    const r = readings[id];
    return {
      text: sample.text,
      reading: {
        is_health_document: true, legible: true, title: r.title, document_date: r.date, medical_field: r.field,
        for_name_as_written: r.written, for_person_id: people.find((p) => p.name === r.who)?.id ?? null, summary: r.summary,
        items: r.found.map((f) => ({
          date: null, time: null, end_time: null, place: null, details: null, recommended: false, due_within_days: null, result_type: null,
          source_page: 1, confidence: 'high', ...f,
        })),
      },
    };
  }
  return null;
}
