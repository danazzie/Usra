// A school or clinic form, filled from the person's record. Each answer keeps where it came from. What the
// record doesn't say stays empty, and what only a parent can decide (a permission, a signature) is never filled.
// The two forms are made up, in the shape such forms usually have. No Claude call: the answers are copied, not written.
import type { Db } from './db.ts';
import { longDate } from './dates.ts';
import type { Person } from './people.ts';

export type Source = { text: string; documentId: string | null };
export type Answer = { key: string; value: string; source: Source | null; edited: boolean };
type Field = { key: string; label: string; from?: string; /** Why it is left for the family. */ yours?: string; long?: true };
type Template = { title: string; from: string; children: boolean; sections: { title: string; fields: Field[] }[] };

const about: Field[] = [
  { key: 'name', label: 'Name', from: 'name' },
  { key: 'born', label: 'Date of birth', from: 'born' },
];
const health: Field[] = [
  { key: 'allergies', label: 'Allergies', from: 'allergies', long: true },
  { key: 'conditions', label: 'Health conditions', from: 'conditions', long: true },
  { key: 'medicines', label: 'Medicines taken now', from: 'medicines', long: true },
];
const insurance: Field[] = [
  { key: 'insurer', label: 'Insurance company', from: 'insurer' },
  { key: 'member', label: 'Member number', from: 'member' },
];
export const templates: Record<string, Template> = {
  school_health: {
    title: 'School health form', from: 'Al Bidaya Nursery and School (demo)', children: true,
    sections: [
      { title: 'About your child', fields: [...about, { key: 'class', label: 'Class', yours: 'Not in the record.' }] },
      { title: 'Health', fields: [...health, { key: 'vaccines', label: 'Vaccinations given', from: 'vaccines', long: true }, { key: 'diet', label: 'Foods to avoid at school', yours: 'Yours to decide. Check the allergies above.', long: true }] },
      { title: 'Insurance', fields: insurance },
      { title: 'Contact and permission', fields: [
        { key: 'parent', label: 'Parent or guardian', from: 'me' },
        { key: 'phone', label: 'Phone number for emergencies', from: 'phone' },
        { key: 'permission', label: 'May the school nurse give medicine?', yours: 'Only you can decide this.' },
        { key: 'signature', label: 'Signature and date', yours: 'Sign it yourself, after you have read it.' },
      ] },
    ],
  },
  clinic_new: {
    title: 'New patient form', from: 'West Bay Family Clinic (demo)', children: false,
    sections: [
      { title: 'About the patient', fields: about },
      { title: 'Health', fields: [...health, { key: 'operations', label: 'Operations or hospital stays', yours: 'Not in the record.', long: true }] },
      { title: 'Insurance', fields: insurance },
      { title: 'This visit', fields: [
        { key: 'reason', label: 'Reason for the visit', yours: 'Write it in your own words.', long: true },
        { key: 'phone', label: 'Phone number', from: 'phone' },
        { key: 'signature', label: 'Signature and date', yours: 'Sign it yourself, after you have read it.' },
      ] },
    ],
  },
};
export const fieldsOf = (t: Template) => t.sections.flatMap((s) => s.fields);

/** Reads with the caller's own rights, so a form never holds more than they may see. */
export async function fillForm(db: Db, person: Person, templateId: string): Promise<Answer[]> {
  const facts = (await db.query(
    `SELECT f.kind, f.value, f.occurred_on, f.origin, i.id AS document_id, i.title AS document
     FROM usra.passport_facts f LEFT JOIN usra.extracted_items e ON e.id = f.extracted_item_id LEFT JOIN usra.inbox_items i ON i.id = e.inbox_item_id AND i.status <> 'rejected'
     WHERE f.person_id = $1 AND f.status = 'active' AND f.kind IN ('allergy', 'condition', 'medication', 'immunisation_record') ORDER BY f.occurred_on DESC NULLS LAST, f.approved_at DESC`, [person.id])).rows;
  const supplies = (await db.query(`SELECT name, directions_as_written FROM usra.supplies WHERE person_id = $1 AND kind = 'medicine' AND status = 'active' ORDER BY name`, [person.id])).rows;
  const card = (await db.query(`SELECT insurer_name, member_number FROM usra.coverages WHERE person_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`, [person.id])).rows[0];
  const born = (await db.query(`SELECT date_of_birth FROM usra.person_basics() WHERE person_id = $1`, [person.id])).rows[0]?.date_of_birth as string | null;
  const me = (await db.query(`SELECT display_name FROM usra.my_account()`)).rows[0]?.display_name as string | null;
  const typed = `${person.relation === 'self' ? 'Your' : `${person.name}’s`} record, typed in by the family`;
  const name = (f: Record<string, any>) => String(f.value.name ?? f.value.label ?? '').trim();
  const sourceOf = (rows: Record<string, any>[]): Source => {
    const docs = [...new Map(rows.filter((r) => r.document_id).map((r) => [r.document_id, r.document as string])).entries()];
    const hand = rows.some((r) => !r.document_id);
    return { text: [hand ? typed : null, ...docs.slice(0, 2).map(([, title]) => title)].filter(Boolean).join(' · '), documentId: !hand && docs.length === 1 ? docs[0][0] : null };
  };
  const list = (rows: Record<string, any>[], line: (r: Record<string, any>) => string) => (rows.length ? { value: rows.map(line).join('\n'), source: sourceOf(rows) } : null);
  const of = (kind: string) => facts.filter((f) => f.kind === kind && !f.value.none_known && name(f));
  const today = new Date().toISOString().slice(0, 10);
  // A medicine on file both as a supply and in a letter is one medicine.
  const counted = new Set(supplies.map((s) => s.name.toLowerCase()));
  const medicines = [
    ...supplies.map((s) => ({ value: { name: s.name, details: s.directions_as_written }, document_id: null })),
    ...of('medication').filter((f) => !counted.has(name(f).toLowerCase())),
  ];
  const from: Record<string, { value: string; source: Source } | null> = {
    name: { value: person.name, source: { text: `${person.relation === 'self' ? 'Your' : `${person.name}’s`} record. Check it matches the ID card.`, documentId: null } },
    born: born ? { value: longDate(born).replace(/^\w+ /, ''), source: { text: typed, documentId: null } } : null,
    allergies: list(of('allergy'), (f) => [name(f), f.value.reaction ?? f.value.details].filter(Boolean).join(': '))
      // "None known" is an answer someone gave. Nothing recorded is a gap, and stays one.
      ?? (facts.some((f) => f.kind === 'allergy' && f.value.none_known) ? { value: 'None known', source: { text: typed, documentId: null } } : null),
    conditions: list(of('condition'), (f) => [name(f), f.value.details].filter(Boolean).join(': ')),
    medicines: list(medicines, (f) => [name(f), f.value.details].filter(Boolean).join(': ')),
    vaccines: list(of('immunisation_record').filter((f) => !f.occurred_on || f.occurred_on <= today), (f) => [name(f), f.occurred_on ? longDate(f.occurred_on).replace(/^\w+ /, '') : 'date not written'].join(', ')),
    insurer: card ? { value: card.insurer_name, source: { text: 'The insurance card', documentId: null } } : null,
    member: card ? { value: card.member_number, source: { text: 'The insurance card', documentId: null } } : null,
    me: me ? { value: me, source: { text: 'Your account', documentId: null } } : null,
    phone: null,       // Usra signs people in by email and holds no phone number
  };
  return fieldsOf(templates[templateId]).map((f) => {
    const a = f.from ? from[f.from] : null;
    return { key: f.key, value: a?.value ?? '', source: a?.source ?? null, edited: false };
  });
}
