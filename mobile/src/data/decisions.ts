import { useQuery } from '@tanstack/react-query';
import type { Href } from 'expo-router';

import { api } from '@/api/client';
import type { Delivery, TaskNews, TaskSummary } from '@/api/types';

export type Decision = {
  /** The person's id. */
  who: string;
  topic: string;
  /** How Usra is handling it. */
  channel: string;
  question: string;
  href: Href;
};

/** Everything Usra is doing for the family. Today, Family, a person's page and the Usra tab share this. */
export function useTasks() {
  return useQuery({
    queryKey: ['tasks'],
    queryFn: () => api<{ tasks: TaskSummary[]; deliveries: Delivery[]; news: TaskNews[] }>('/tasks'),
    refetchInterval: 10_000,
  });
}

const questionFor = (t: TaskSummary) =>
  // AP6: short here; the task page shows what changed, side by side.
  / changed the time and the price\./.test(t.question ?? '') ? `${t.counterparty} changed the time and the price. Still book it?`
  : t.question ? (t.kind === 'share' ? `Send your insurance card to ${t.counterparty?.replace(' (demo)', '')}?` : t.question.replace(/\.$/, '?').replace(/^Book /, 'Book '))
  : t.note.startsWith('That time was taken') ? 'That time was taken. Choose another?'
  : t.kind === 'booking' ? 'Choose a place and time' : t.kind === 'change' ? 'Choose a new time' : t.note;

/** What waits for the user's OK. Opens the full request; nothing is ever approved from a list. */
export function useDecisions(): Decision[] {
  const tasks = useTasks();
  return (tasks.data?.tasks ?? []).filter((t) => t.group === 'needs_you').map((t) => ({
    who: t.personId,
    topic: t.title.replace(` for ${t.personName}`, ''),
    channel: [t.channel, t.counterparty].filter(Boolean).join(' · '),
    question: questionFor(t),
    href: `/task/${t.id}` as Href,
  }));
}
