import type { Href } from 'expo-router';

import { dentists, people, personIds, type Approvals } from '@/data/demo';

export type Answer = { text: string; open?: { label: string; href: Href } };

export const suggestions = ["Refill Mama's tablets", 'Check dental cover', "Book Omar's dentist"];

/** Scripted replies for the demo. The real Concierge agent will replace this function. */
export function answerFor(request: string, approvals: Approvals): Answer {
  const said = (pattern: RegExp) => pattern.test(request.toLowerCase());

  // Checked first, so a medical question never gets a logistics answer.
  if (said(/\b(dose|dosage|pain|hurts?|symptoms?|sick|fever|side effects?|diagnos\w*|should \w+ (take|stop)|safe to|how (many|much))\b/)) {
    return { text: "I can't give medical advice. Please ask your doctor or pharmacist. In an emergency, call 999." };
  }
  if (said(/\b(allerg\w*|records?)\b/)) {
    const who = personIds.find((person) => said(new RegExp(`\\b${person}\\b`))) ?? 'sara';
    return { text: 'You will find that in the health record.', open: { label: `Open ${people[who].name}'s record`, href: `/person/${who}` } };
  }
  if (said(/\b(cover|covered|coverage|network)\b/)) {
    if (approvals.dentalBooked) {
      const { name, network } = dentists[approvals.dentist];
      return { text: `You booked ${name}. Status: ${network.text.toLowerCase()}. The clinic confirms what you pay.`, open: { label: 'See the booking', href: '/booking/done' } };
    }
    return { text: "Pearl Kids Dental is in your plan's network. I can't confirm the other two dentists, so ask them what you would pay.", open: { label: 'See 3 dentists', href: '/booking/choose' } };
  }
  if (said(/\b(refill|reorder|tablets?|medicines?|prescription)\b/)) {
    return { text: "Mama's blood pressure tablets were reordered this morning. They arrive today, between 2 and 4 pm, so there is nothing to do." };
  }
  if (said(/\b(dentist|dental|tooth|teeth)\b/)) {
    return approvals.dentalBooked
      ? { text: "Omar's check-up is booked.", open: { label: 'See the booking', href: '/booking/done' } }
      : { text: 'I found 3 dentists for Omar. You choose one, and I book only after your OK.', open: { label: 'See 3 dentists', href: '/booking' } };
  }
  if (said(/\b(lens|lenses|optician|optics|insurance card)\b/)) {
    return { text: "Here is where Sara's contact lenses stand.", open: { label: 'Open contact lenses', href: '/task/lenses' } };
  }
  if (said(/\b(hearing)\b/)) {
    return { text: "Here is the plan for Mama's hearing aid service.", open: { label: 'Open hearing aid service', href: '/task/hearing' } };
  }
  if (said(/\b(delivery|delivered|deliver)\b/)) {
    return { text: "Mama's order from Wellcare Pharmacy arrives today, between 2 and 4 pm." };
  }
  if (said(/\b(document|letter|photo|screenshot|pdf|scan|upload|file)\b/)) {
    return { text: 'You can add it here. In this demo I can only read the samples.', open: { label: 'Add a document', href: '/add' } };
  }
  if (said(/\b(week|calendar|schedule)\b/)) {
    return { text: "Here is your family's week.", open: { label: 'See week', href: '/week' } };
  }
  return { text: "I can't do that in this demo yet. Try one of the suggestions." };
}
