import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { Reminder } from '@/api/types';
import { Avatar } from '@/components/avatar';
import { useOrder } from '@/components/order';
import { Pill, TextButton } from '@/components/small-button';
import { InlineError } from '@/components/states';
import { clock, dayLabel, usePeople, useToday } from '@/state/people';
import { section } from '@/theme/web';

function words(r: Reminder, today: string) {
  const day = dayLabel(r.dueOn, today);
  const on = day === 'Today' || day === 'Tomorrow' ? day.toLowerCase() : `on ${day}`;
  const past = r.dueOn < today;
  switch (r.kind) {
    case 'refill': return { title: past ? `${r.title} may have run out` : `${r.title} runs out ${on}`, note: 'Counted from the last pack.' };
    case 'expiry': return { title: past ? `${r.title} has expired` : `${r.title} expires ${on}`, note: 'Ask the pharmacy about a new one.' };
    case 'renewal': return { title: past ? `${r.title} cover has ended` : `${r.title} cover ends ${on}`, note: 'Check that the renewal is arranged.' };
    default: return { title: r.title, note: `${day}${r.time ? `, ${clock(r.time)}` : ''}` };
  }
}

/** One policy often covers several people: that is one thing to remember, not three. */
function grouped(items: Reminder[]) {
  const groups = new Map<string, Reminder[]>();
  for (const r of items) {
    const key = r.kind === 'renewal' ? `renewal:${r.title}:${r.dueOn}` : `${r.kind}:${r.sourceId}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups].map(([key, all]) => ({ key, all, first: all[0] }));
}
const names = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

/** RM2, MS2, MS3, IC2: easy to miss, and easy to answer. */
export function Reminders() {
  const client = useQueryClient();
  const today = useToday();
  const { name } = usePeople();
  const [all, setAll] = useState(false);
  const due = useQuery({ queryKey: ['reminders'], queryFn: () => api<{ items: Reminder[] }>('/reminders').then((r) => r.items) });
  const answer = useMutation({
    mutationFn: ({ all, a }: { key: string; all: Reminder[]; a: 'got_it' | 'later' }) =>
      Promise.all(all.map((r) => api('/reminders', { body: { kind: r.kind, sourceId: r.sourceId, dueOn: r.dueOn, answer: a } }))),
    onSettled: () => client.invalidateQueries({ queryKey: ['reminders'] }),
  });
  const order = useOrder();
  const items = grouped(due.data ?? []);
  if (due.isError && !due.data) return <View className="px-5 pt-6"><InlineError error="Usra couldn’t load your reminders." /></View>;
  if (items.length === 0) return null;
  const shown = all ? items : items.slice(0, 3);
  return (
    <View className="px-5 pt-8">
      <Text accessibilityRole="header" {...section} className="mb-2 text-start font-bold text-[17px] text-ink">Don’t forget</Text>
      <View className="gap-2.5">
        {shown.map(({ key, all: same, first: r }) => {
          const { title, note } = words(r, today);
          const answering = answer.isPending && answer.variables.key === key;
          return (
            <View key={key} className={`gap-2.5 bg-soft p-4 ${answering ? 'opacity-50' : ''}`} style={{ borderRadius: 18 }}>
              <View className="flex-row items-center gap-3">
                <Avatar who={r.personId} size={36} />
                <View className="flex-1">
                  <Text className="text-start font-bold text-base leading-[21px] text-ink">{title}</Text>
                  <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{names(same.map((s) => name(s.personId)))} · {note}</Text>
                </View>
              </View>
              <View className="flex-row flex-wrap gap-2">
                <Pill role="button" selected label="Got it" onPress={() => !answer.isPending && answer.mutate({ key, all: same, a: 'got_it' })} />
                {r.canOrder && <Pill white role="button" selected={false} label={order.isPending && order.variables.supplyId === r.sourceId ? 'Opening…' : 'Order more'} onPress={() => !order.isPending && order.mutate({ personId: r.personId, supplyId: r.sourceId })} />}
                {r.laterOn && (
                  <Pill
                    white role="button" selected={false} label={`Remind me ${dayLabel(r.laterOn, today) === 'Tomorrow' ? 'tomorrow' : dayLabel(r.laterOn, today)}`} 
                    onPress={() => !answer.isPending && answer.mutate({ key, all: same, a: 'later' })}
                  />
                )}
              </View>
            </View>
          );
        })}
      </View>
      {items.length > 3 && <View className="pt-1"><TextButton label={all ? 'Show fewer' : `Show ${items.length - 3} more`} onPress={() => setAll(!all)} /></View>}
      <InlineError error={answer.error ?? order.error} />
    </View>
  );
}
