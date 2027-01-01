import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { ActivityPage } from '@/api/types';
import { PushedScreen, Title } from '@/components/screen';
import { Pill } from '@/components/small-button';
import { ErrorState, Loading } from '@/components/states';
import { clock, dayLabel, isoDay, usePeople, useToday } from '@/state/people';
import { section } from '@/theme/web';

/** PR10: who opened the record, and what was shared. */
export default function ActivityScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const today = useToday();
  const { timezone } = usePeople();
  const [show, setShow] = useState<'privacy' | 'all'>('privacy');
  const page = useQuery({
    queryKey: ['person', id, 'activity', show],
    queryFn: () => api<ActivityPage>(`/people/${id}/activity?show=${show}`),
    placeholderData: keepPreviousData,
  });
  if (page.isPending) return <PushedScreen><Loading /></PushedScreen>;
  if (page.isError) return <ErrorState error={page.error} onRetry={() => page.refetch()} />;
  const days: { day: string; items: ActivityPage['items'] }[] = [];
  for (const item of page.data.items) {
    const day = isoDay(new Date(item.at), timezone);
    if (days.at(-1)?.day !== day) days.push({ day, items: [] });
    days.at(-1)!.items.push(item);
  }
  const time = (at: string) => clock(new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(at)));
  return (
    <PushedScreen>
      <Title note={`What happened in ${page.data.person.name}’s record. Nobody can change or delete this list.`}>Activity</Title>
      <View accessibilityRole="radiogroup" accessibilityLabel="What to show" className="flex-row gap-2 px-5 pt-4">
        <Pill label="Looked at or shared" selected={show === 'privacy'} onPress={() => setShow('privacy')} />
        <Pill label="Everything" selected={show === 'all'} onPress={() => setShow('all')} />
      </View>
      {days.length === 0 && (
        <Text className="px-5 pt-6 text-start font-normal text-[15px] leading-[22px] text-ink-2">
          {show === 'privacy' ? 'Nobody else has opened the record, and nothing has been shared.' : 'Nothing has happened yet.'}
        </Text>
      )}
      {days.map((d) => (
        <View key={d.day} className="px-5 pt-5">
          <Text accessibilityRole="header" {...section} className="text-start font-bold text-[15px] text-ink-2">{dayLabel(d.day, today)}</Text>
          {d.items.map((i) => (
            <View key={i.id} className="flex-row gap-3 border-b border-rule py-3">
              <Text className="w-[72px] text-start font-normal text-sm leading-[21px] text-ink-2">{time(i.at)}</Text>
              <View className="flex-1">
                <Text className="text-start font-semibold text-[15.5px] leading-[21px] text-ink">{i.text}{i.about ? `: ${i.about}` : ''}</Text>
                <Text className="text-start font-normal text-sm leading-5 text-ink-2">{i.who}</Text>
                {i.shared.length > 0 && <Text className="text-start font-normal text-sm leading-5 text-ink-2">Shared: {i.shared.join(', ')}</Text>}
              </View>
            </View>
          ))}
        </View>
      ))}
    </PushedScreen>
  );
}
