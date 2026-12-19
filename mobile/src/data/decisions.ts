import type { Href } from 'expo-router';

import type { Approvals, PersonId } from '@/data/demo';

export type Decision = {
  who: PersonId;
  topic: string;
  /** How Usra is handling it. */
  channel: string;
  question: string;
  href: Href;
};

/** Everything waiting for the user's OK. Today and the Usra tab both show this list. */
export function pendingDecisions(approvals: Approvals): Decision[] {
  const decisions: Decision[] = [];
  if (approvals.insuranceCard === 'waiting') {
    decisions.push({ who: 'sara', topic: 'Contact lenses', channel: 'WhatsApp · Corniche Optics', question: 'Send your insurance card to Corniche Optics?', href: '/task/lenses' });
  }
  if (!approvals.dentalBooked) {
    decisions.push({ who: 'omar', topic: 'Dentist, due by 6 Jan', channel: 'Online booking', question: 'Choose from 3 dentists', href: '/booking' });
  }
  return decisions;
}
