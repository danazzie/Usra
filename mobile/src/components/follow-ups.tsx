import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { FollowUps as Page } from '@/api/types';
import { CheckRow } from '@/components/check-row';
import { RecordRow } from '@/components/record-row';
import { ActionButton } from '@/components/screen';
import { ErrorNote } from '@/components/states';
import { dayLabel, useToday } from '@/state/people';
import { section } from '@/theme/web';

/** After the visit: what the document recommends. The family ticks what Usra should book; each still needs a time and an OK. */
export function FollowUps({ documentId, voice }: { documentId: string; voice?: boolean }) {
  const router = useRouter();
  const client = useQueryClient();
  const today = useToday();
  const [off, setOff] = useState<string[]>([]);
  const page = useQuery({ queryKey: ['follow-ups', documentId], queryFn: () => api<Page>(`/inbox/${documentId}/follow-ups`) });
  const ask = useMutation({
    mutationFn: (eventIds: string[]) => api<{ taskIds: string[] }>(`/inbox/${documentId}/follow-ups`, { body: { eventIds } }),
    onSuccess: async ({ taskIds }) => {
      await Promise.all([client.invalidateQueries({ queryKey: ['follow-ups', documentId] }), client.invalidateQueries({ queryKey: ['tasks'] })]);
      if (taskIds.length === 1) router.push(`/task/${taskIds[0]}`);
    },
  });
  if (page.isError) return <ErrorNote error="Usra couldn’t load what this recommends." onRetry={() => page.refetch()} />;
  const items = page.data?.items ?? [];
  if (items.length === 0) return null;
  const canAsk = page.data!.canAsk;
  const ready = canAsk ? items.filter((i) => i.state === 'ready') : [];
  const chosen = ready.filter((i) => !off.includes(i.eventId)).map((i) => i.eventId);
  const rest = items.filter((i) => !ready.includes(i));
  const by = (day: string) => `By ${dayLabel(day, today)}${day.slice(0, 4) === today.slice(0, 4) ? '' : ` ${day.slice(0, 4)}`}`;
  return (
    <View className="bg-wait p-4" style={{ borderRadius: 18 }}>
      <Text accessibilityRole="header" {...section} className="text-start font-bold text-[17px] leading-[23px] text-ink">What comes next</Text>
      <Text className="text-start font-normal text-sm leading-5 text-wait-ink">{voice ? 'Your note mentions this.' : 'The document recommends this.'} {ready.length ? 'Tick what Usra should find times for.' : ''}</Text>
      {ready.map((i) => (
        <CheckRow key={i.eventId} on={!off.includes(i.eventId)} title={i.title} note={by(i.dueOn)} onPress={() => setOff(off.includes(i.eventId) ? off.filter((x) => x !== i.eventId) : [...off, i.eventId])} />
      ))}
      {rest.map((i, n) => (
        <RecordRow
          key={i.eventId} title={i.title} last={n === rest.length - 1 && ready.length === 0}
          note={i.state === 'asked' ? 'Usra is on it. Open it to see where it stands.' : i.state === 'done' ? 'Done' : `${by(i.dueOn)}. In the calendar as a reminder, not booked.`}
          href={i.state === 'asked' ? `/task/${i.taskId}` : `/event/${i.eventId}`}
        />
      ))}
      {ready.length > 0 && (
        <View className="gap-2 pt-3">
          <View className="flex-row">
            <ActionButton busy={ask.isPending || chosen.length === 0} label={ask.isPending ? 'Asking…' : chosen.length === 0 ? 'Tick at least one' : `Ask Usra to book ${chosen.length === 1 ? 'it' : `these ${chosen.length}`}`} onPress={() => ask.mutate(chosen)} />
          </View>
          <Text className="text-start font-normal text-sm leading-5 text-ink-2">Nothing is booked until you choose a time and approve it.</Text>
        </View>
      )}
      {ask.error && <ErrorNote error={ask.error} />}
    </View>
  );
}
