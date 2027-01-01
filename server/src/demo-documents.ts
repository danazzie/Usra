// The demo family's documents (FICTIONAL): seven already filed and two waiting in the Inbox, so a
// visitor has something to open, search and ask about. Written by hand in the shape Claude's reading
// has, so no Claude call is needed. Added once by src/migrate.ts or scripts/db.sh, and again by the
// nightly refresh (src/demo-refresh.ts), with dates counted from that day.
// No real clinic, insurer or patient is named. Results are "as written" on made-up reports: no advice.
import { createHash } from 'node:crypto';

import type { ClientBase } from 'pg';

import { READER_VERSION } from './agents/reader.ts';
import { addDays, longDate } from './dates.ts';
import { demoFile } from './photos/index.ts';
import { chunksFor } from './rag/index.ts';

const HH = '5a5a0000-0000-4000-8000-0000000000aa';
const SARA = '5a5a0000-0000-4000-8000-000000000001';
const person = {
  sara: '5a5a0000-0000-4000-8000-0000000000b1', omar: '5a5a0000-0000-4000-8000-0000000000b2',
  mama: '5a5a0000-0000-4000-8000-0000000000b3', layla: '5a5a0000-0000-4000-8000-0000000000b4',
};

type Found = {
  kind: string; label: string; quote: string; date?: string; time?: string; place?: string; details?: string;
  result?: string; recommendedWithin?: number;
};
type DemoDocument = {
  key: string; who: keyof typeof person | null; state: 'filed' | 'needs_review' | 'needs_owner';
  title: string; filename: string; field: string; daysAgo: number; summary: string;
  text: string; found: Found[];
};

/** "24 January 2027", as letters write it. */
const plain = (day: string) => longDate(day).replace(/^\w+ /, '');

export function demoDocuments(today: string): DemoDocument[] {
  const ago = (n: number) => addDays(today, -n);
  const year = today.slice(0, 4);
  const allergyVisit = addDays(today, 10), card = addDays(today, 18), skinReview = addDays(today, 1), asthmaReview = addDays(today, 9);
  return [
    {
      key: 'mama-lab', who: 'mama', state: 'filed', title: 'Lab report, Corniche Medical Laboratory', filename: 'Lab report.jpg',
      field: 'general', daysAgo: 20, summary: 'Blood test results for Huda A.: blood count, thyroid and vitamin B12.',
      text: `CORNICHE MEDICAL LABORATORY (DEMO)
Laboratory report

Patient: Huda A.
Sample taken: ${plain(ago(20))}
Requested by: Dr. Karim Nasser, Pearl Family Clinic

Results
Haemoglobin: 12.9 g/dL (reference range 12.0 to 15.5)
Thyroid (TSH): 2.1 mIU/L (reference range 0.4 to 4.0)
Vitamin B12: 210 pg/mL (reference range 200 to 900)

Notes
Please discuss these results with your doctor.
Bring this report to your next visit.`,
      found: [
        { kind: 'test_result', result: 'blood_test', label: 'Haemoglobin', date: ago(20), place: 'Corniche Medical Laboratory (demo)', details: 'As written: 12.9 g/dL (reference range on the report: 12.0 to 15.5).', quote: 'Haemoglobin: 12.9 g/dL (reference range 12.0 to 15.5)' },
        { kind: 'test_result', result: 'blood_test', label: 'Thyroid (TSH)', date: ago(20), place: 'Corniche Medical Laboratory (demo)', details: 'As written: 2.1 mIU/L (reference range on the report: 0.4 to 4.0).', quote: 'Thyroid (TSH): 2.1 mIU/L (reference range 0.4 to 4.0)' },
        { kind: 'test_result', result: 'blood_test', label: 'Vitamin B12', date: ago(20), place: 'Corniche Medical Laboratory (demo)', details: 'As written: 210 pg/mL (reference range on the report: 200 to 900).', quote: 'Vitamin B12: 210 pg/mL (reference range 200 to 900)' },
      ],
    },
    {
      key: 'mama-medicines', who: 'mama', state: 'filed', title: 'Medicine list, Pearl Family Clinic', filename: 'Medicine list.jpg',
      field: 'cardiology', daysAgo: 95, summary: 'The medicines Huda A. takes, as listed after her heart clinic visit.',
      text: `PEARL FAMILY CLINIC (DEMO)
Heart clinic - medicine list

Patient: Huda A.
Date: ${plain(ago(95))}
Doctor: Dr. Karim Nasser

Medicines
Amlodipine 5 mg: one tablet in the morning
Atorvastatin 20 mg: one tablet in the evening

Instructions
Keep a diary of home blood pressure readings and bring it to the next visit.
Ask your pharmacist before taking any new medicine, including ones sold without a prescription.`,
      found: [
        { kind: 'medication', label: 'Amlodipine 5 mg', details: 'One tablet in the morning.', quote: 'Amlodipine 5 mg: one tablet in the morning' },
        { kind: 'medication', label: 'Atorvastatin 20 mg', details: 'One tablet in the evening.', quote: 'Atorvastatin 20 mg: one tablet in the evening' },
        { kind: 'instruction', label: 'Blood pressure diary', details: 'Bring it to the next visit.', quote: 'Keep a diary of home blood pressure readings and bring it to the next visit.' },
        { kind: 'instruction', label: 'Check new medicines with the pharmacist', quote: 'Ask your pharmacist before taking any new medicine, including ones sold without a prescription.' },
      ],
    },
    {
      key: 'mama-hearing', who: 'mama', state: 'filed', title: 'Hearing aid service plan, Pearl Hearing Care', filename: 'Hearing aid service plan.jpg',
      field: 'ear_nose_throat', daysAgo: 190, summary: 'What the service plan for the hearing aids of Huda A. covers.',
      text: `PEARL HEARING CARE (DEMO)
Service plan

Customer: Huda A.
Date: ${plain(ago(190))}

Hearing aids: two, behind the ear
Battery size: 312
Warranty until: ${plain(addDays(today, 540))}

The plan covers cleaning and adjustment twice a year.
Lost hearing aids are not covered.`,
      found: [
        { kind: 'instruction', label: 'Hearing aid battery size', details: 'Size 312.', quote: 'Battery size: 312' },
        { kind: 'coverage', label: 'Hearing aid warranty', details: `Until ${plain(addDays(today, 540))}.`, quote: `Warranty until: ${plain(addDays(today, 540))}` },
        { kind: 'coverage', label: 'Hearing aid service plan', details: 'Cleaning and adjustment twice a year. Lost hearing aids are not covered.', quote: 'The plan covers cleaning and adjustment twice a year.' },
      ],
    },
    {
      key: 'omar-asthma', who: 'omar', state: 'filed', title: 'School asthma letter, Al Nakheel Paediatrics', filename: 'School asthma letter.jpg',
      field: 'paediatrics', daysAgo: 45, summary: 'A letter for school about Omar S., his inhaler and his next asthma review.',
      text: `AL NAKHEEL PAEDIATRICS (DEMO)
Letter for school

Date: ${plain(ago(45))}
Child: Omar S., age 6

Omar has mild asthma.

What school should have
His blue reliever inhaler and his spacer, both labelled with his name.
A copy of his asthma plan, kept by the school nurse.

Before sport
Omar can join in sport. His inhaler should be close by.

Next asthma review: ${longDate(asthmaReview)}, 3:30 pm

Dr. Rana Haddad`,
      found: [
        { kind: 'instruction', label: 'What school should have', details: 'Blue reliever inhaler and spacer, labelled with his name, and a copy of his asthma plan.', quote: 'His blue reliever inhaler and his spacer, both labelled with his name.' },
        { kind: 'instruction', label: 'Sport', details: 'His inhaler should be close by.', quote: 'Omar can join in sport. His inhaler should be close by.' },
        { kind: 'contact', label: 'Dr. Rana Haddad', place: 'Al Nakheel Paediatrics (demo)', quote: 'Dr. Rana Haddad' },
      ],
    },
    {
      key: 'layla-skin', who: 'layla', state: 'filed', title: 'Skin care sheet, Al Nakheel Paediatrics', filename: 'Skin care sheet.jpg',
      field: 'dermatology', daysAgo: 27, summary: 'Skin care instructions for Layla S. and the date of her review.',
      text: `AL NAKHEEL PAEDIATRICS (DEMO)
Skin care sheet

Child: Layla S., age 10 months
Date: ${plain(ago(27))}

Instructions
Use the plain moisturiser after every bath.
Dress her in soft cotton. Avoid perfumed soap.

Review: ${longDate(skinReview)}, 4:30 pm
Bring the moisturiser you are using.

Dr. Rana Haddad`,
      found: [
        { kind: 'instruction', label: 'Moisturiser after every bath', quote: 'Use the plain moisturiser after every bath.' },
        { kind: 'instruction', label: 'Clothes and soap', details: 'Soft cotton. No perfumed soap.', quote: 'Dress her in soft cotton. Avoid perfumed soap.' },
        { kind: 'instruction', label: 'Bring to the skin review', details: 'The moisturiser in use.', quote: 'Bring the moisturiser you are using.' },
      ],
    },
    {
      key: 'sara-insurance', who: 'sara', state: 'filed', title: 'Insurance summary, Doha Health Plus', filename: 'Insurance summary.jpg',
      field: 'general', daysAgo: 60, summary: 'What the Family Gold plan covers, for Sara A. and her children.',
      text: `DOHA HEALTH PLUS (DEMO INSURER)
Family Gold - summary of cover

Date: ${plain(ago(60))}
Policy holder: Sara A.
Also covered: Omar S., Layla S.
Cover runs until 31 December ${year}

What is covered
Dental: two check-ups and two cleanings a year for each person
Glasses and contact lenses: up to QAR 800 a year
Children's vaccines on the national schedule: covered in full

What needs approval first
Planned hospital stays and MRI scans

Show your insurance card at reception.`,
      found: [
        { kind: 'coverage', label: 'Dental cover', details: 'Two check-ups and two cleanings a year for each person.', quote: 'Dental: two check-ups and two cleanings a year for each person' },
        { kind: 'coverage', label: 'Glasses and contact lenses', details: 'Up to QAR 800 a year.', quote: 'Glasses and contact lenses: up to QAR 800 a year' },
        { kind: 'coverage', label: 'Children’s vaccines', details: 'Covered in full on the national schedule.', quote: "Children's vaccines on the national schedule: covered in full" },
        { kind: 'coverage', label: 'Needs approval first', details: 'Planned hospital stays and MRI scans.', quote: 'Planned hospital stays and MRI scans' },
      ],
    },
    {
      key: 'sara-lenses', who: 'sara', state: 'filed', title: 'Contact lens prescription, Doha Optics', filename: 'Contact lens prescription.jpg',
      field: 'ophthalmology', daysAgo: 130, summary: 'The contact lens prescription for Sara A.',
      text: `DOHA OPTICS (DEMO)
Contact lens prescription

Name: Sara A.
Date: ${plain(ago(130))}

Right eye: -2.25
Left eye: -2.00
Type: monthly lenses

Valid until: ${plain(addDays(ago(130), 365))}`,
      found: [
        { kind: 'prescription_optical', label: 'Contact lenses, right eye', details: 'As written: -2.25, monthly lenses.', quote: 'Right eye: -2.25' },
        { kind: 'prescription_optical', label: 'Contact lenses, left eye', details: 'As written: -2.00, monthly lenses.', quote: 'Left eye: -2.00' },
        { kind: 'instruction', label: 'Prescription valid until', details: plain(addDays(ago(130), 365)), quote: `Valid until: ${plain(addDays(ago(130), 365))}` },
      ],
    },
    {
      key: 'layla-allergy', who: 'layla', state: 'needs_review', title: 'Allergy clinic appointment, Al Wakra Hospital', filename: 'Allergy clinic letter.jpg',
      field: 'paediatrics', daysAgo: 1, summary: 'An allergy clinic appointment for Layla S., with what to bring.',
      text: `AL WAKRA HOSPITAL (DEMO)
Children's allergy clinic

Date: ${plain(ago(1))}

Dear parent or guardian,

Layla S. has an appointment at the allergy clinic.

Appointment: ${longDate(allergyVisit)}, 9:15 am
Place: Clinic 2, ground floor

Please bring a list of the foods she has tried and any photos of her reaction to egg.
A hearing check is advised within 8 weeks.`,
      found: [
        { kind: 'appointment', label: 'Allergy clinic', date: allergyVisit, time: '09:15', place: 'Clinic 2, ground floor, Al Wakra Hospital (demo)', quote: `Appointment: ${longDate(allergyVisit)}, 9:15 am` },
        { kind: 'instruction', label: 'What to bring', details: 'A list of the foods she has tried and any photos of her reaction to egg.', quote: 'Please bring a list of the foods she has tried and any photos of her reaction to egg.' },
        { kind: 'check_up', label: 'Hearing check', recommendedWithin: 56, quote: 'A hearing check is advised within 8 weeks.' },
      ],
    },
    {
      key: 'whose-card', who: null, state: 'needs_owner', title: 'Appointment card, West Bay Family Clinic', filename: 'Appointment card.jpg',
      field: 'general', daysAgo: 0, summary: 'An appointment card with no name on it. Who is it for?',
      text: `WEST BAY FAMILY CLINIC (DEMO)
Appointment card

Your next appointment: ${longDate(card)}, 10:20 am
With: Dr. Lina Saab

Please arrive 10 minutes early and bring your ID and insurance card.`,
      found: [
        { kind: 'appointment', label: 'Appointment with Dr. Lina Saab', date: card, time: '10:20', place: 'West Bay Family Clinic (demo)', quote: `Your next appointment: ${longDate(card)}, 10:20 am` },
        { kind: 'instruction', label: 'Before the visit', details: 'Arrive 10 minutes early. Bring ID and insurance card.', quote: 'Please arrive 10 minutes early and bring your ID and insurance card.' },
      ],
    },
  ];
}

/** The same id every night for the same document, in the version 4 format the API checks for. */
const demoId = (name: string) => {
  const h = createHash('md5').update(`document:${name}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20)}`;
};

/** In the cloud the file's bytes live in the database, so they are saved in the same transaction. */
const inDatabase = (db: ClientBase) => async (objectKey: string, data: Buffer) => {
  await db.query('INSERT INTO usra_files.stored_files (object_key, data) VALUES ($1, $2)', [objectKey, data]);
};

/** The day in Qatar, by the database's clock. */
const qatarDay = async (db: ClientBase) => (await db.query<{ day: string }>(`SELECT (now() AT TIME ZONE 'Asia/Qatar')::date::text AS day`)).rows[0].day;

/** Makes today's photos (src/photos) ahead of time, so that the transaction that needs them stays short. */
export async function prepareDemoDocuments(db: ClientBase) {
  for (const d of demoDocuments(await qatarDay(db))) await demoFile(d.key, d.text);
}

/** db: a connection as the database owner, inside a transaction that the caller commits. */
export async function addDemoDocuments(db: ClientBase, save: (objectKey: string, data: Buffer) => Promise<void> = inDatabase(db)) {
  const today = await qatarDay(db);
  // Adding a document counts towards the family's plan, which needs to know who is asking.
  await db.query(`SELECT set_config('app.user_id', $1, true)`, [SARA]);
  for (const d of demoDocuments(today)) {
    const id = demoId(d.key), personId = d.who && person[d.who];
    const { data, type, ext } = await demoFile(d.key, d.text);
    const objectKey = `${HH}/${id}.${ext}`, filename = d.filename.replace(/jpg$/, ext);
    const documentDate = addDays(today, -d.daysAgo), filed = d.state === 'filed';
    await save(objectKey, data);
    // Newest first in the Inbox; "added" the day after the letter's date, or this morning.
    await db.query(
      `INSERT INTO usra.inbox_items (id, household_id, person_id, uploaded_by_user_id, source_channel, object_key, content_type, byte_size,
                                     content_sha256, original_filename, status, status_reason, title, medical_field, document_date, created_at)
       VALUES ($1, $2, $3, $4, 'app_upload', $5, $15, $6, $7, $8, $9, $10, $11, $12, $13::date, now() - make_interval(days => greatest($14::int - 1, 0)))`,
      [id, HH, personId, SARA, objectKey, data.length, createHash('sha256').update(data).digest(), filename, d.state, d.summary, d.title, d.field, documentDate, d.daysAgo, type]);
    for (const [i, f] of d.found.entries()) {
      const itemId = demoId(`${d.key}:${i}`);
      const payload = { label: f.label, date: f.date ?? null, time: f.time ?? null, end_time: null, place: f.place ?? null, details: f.details ?? null, due_within_days: f.recommendedWithin ?? null };
      await db.query(
        `INSERT INTO usra.extracted_items (id, household_id, inbox_item_id, person_id, kind, payload, source_page, source_quote, confidence, flags, extractor_version,
                                           medical_field, occurred_on, result_type, review_status, reviewed_by_user_id, reviewed_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, 1, $7, 0.95, $8, $9, $10, $11, $12, $13, $14, $15, now() + make_interval(secs => $16::int / 1000.0))`,
        [itemId, HH, id, personId, f.kind, payload, f.quote, f.recommendedWithin ? ['recommended'] : [], READER_VERSION, d.field, f.date ?? null, f.result ?? null,
         filed ? 'approved' : 'pending', filed ? SARA : null, filed ? new Date() : null, i]);
      if (!filed) continue;
      await db.query(
        `INSERT INTO usra.passport_facts (id, household_id, person_id, extracted_item_id, kind, value, approved_by_user_id, origin, medical_field, occurred_on, result_type)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'document', $8, $9, $10)`,
        [demoId(`${d.key}:${i}:fact`), HH, personId, itemId, f.kind, payload, SARA, d.field, f.date ?? documentDate, f.result ?? null]);
    }
    // For search. Without vectors, as on Vercel: `npm run rag:backfill` adds them on the Mac.
    const reading = { title: d.title, summary: d.summary, document_date: documentDate, items: [] };
    for (const [i, c] of chunksFor([{ page: 1, text: d.text }], reading).entries()) {
      await db.query(`INSERT INTO usra.document_chunks (household_id, inbox_item_id, person_id, chunk_index, page, content) VALUES ($1, $2, $3, $4, $5, $6)`,
        [HH, id, personId, i, c.page, c.text]);
    }
  }
}
