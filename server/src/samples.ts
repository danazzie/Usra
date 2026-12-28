import { addDays } from './dates.ts';

/**
 * Made-up documents for the demo family, written as plain text so Claude reads
 * them like any upload. Dates are relative to today, so the demo never goes stale.
 * No real clinic, person or patient is named.
 */
export type SampleId = 'eyesight' | 'pharmacy' | 'visit_summary' | 'renewal';

const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts }).format(new Date(`${iso}T12:00:00Z`));
const longDate = (iso: string) => fmt(iso, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const shortDate = (iso: string) => fmt(iso, { day: 'numeric', month: 'long', year: 'numeric' });

/** The next given weekday (0 = Sunday) at least `min` days ahead. */
const nextWeekday = (today: string, weekday: number, min = 2) => {
  let d = addDays(today, min);
  while (new Date(`${d}T12:00:00Z`).getUTCDay() !== weekday) d = addDays(d, 1);
  return d;
};

export const samples: Record<SampleId, { label: string; filename: string; text: (today: string) => string }> = {
  eyesight: {
    label: "Omar's eyesight check letter",
    filename: 'Eyesight check letter.txt',
    text: (today) => `AL WAKRA FAMILY HEALTH CENTRE (DEMO)
Children's Eye Clinic

Date: ${shortDate(today)}

Dear parent or guardian,

Omar S. (age 6) is invited to a children's eyesight check.

Appointment: ${longDate(nextWeekday(today, 3))}, 3:30 pm
Place: Clinic 4, Al Wakra Family Health Centre

Please bring his health card and any glasses he already uses.
If you cannot come, call the clinic to change the time.

Children's Eye Clinic team`,
  },
  pharmacy: {
    label: "Mama's pharmacy order",
    filename: 'Wellcare order.txt',
    text: (today) => `WELLCARE PHARMACY (DEMO) - Order confirmation

Order #48213
Placed: ${shortDate(today)}
Customer: Huda A.

Items:
  Amlodipine 5 mg tablets x 30
  Directions on the label: one tablet every morning

Delivery: ${longDate(addDays(today, 1))}, between 2 pm and 4 pm
Address: on file

Thank you for your order.`,
  },
  visit_summary: {
    label: "Omar's visit summary",
    filename: 'Visit summary.txt',
    text: (today) => `AL NAKHEEL PAEDIATRICS (DEMO) - Visit summary

Patient: Omar S.   Age: 6 years
Date of visit: ${shortDate(addDays(today, -3))}
Seen by: Dr. Rana Haddad

Reason for visit: routine check-up.
Weight and height recorded. Vaccinations up to date as shown on his card.

Plan:
- Dental check-up advised within 4 weeks.
- Next routine visit in 12 months.

Dr. Rana Haddad`,
  },
  renewal: {
    label: 'Insurance renewal letter',
    filename: 'Renewal letter.txt',
    text: (today) => `DOHA HEALTH PLUS (DEMO INSURER)
Renewal notice

${shortDate(today)}

Dear Sara A.,

Your family health policy DHP-FAM-20419 renews on ${shortDate(addDays(today, 37))}.
Please check that the details of everyone on the policy are still correct.
If nothing has changed, you don't need to do anything.

Customer care, Doha Health Plus`,
  },
};
