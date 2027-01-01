import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { HandledLine, HandledPage } from '@/api/types';
import { RecordRow } from '@/components/record-row';
import { TextButton } from '@/components/small-button';
import { ErrorNote } from '@/components/states';
import { dayLabel, isoDay, usePeople, useToday } from '@/state/people';
import { section } from '@/theme/web';

/** PR5: when more than one person helps someone, who has done what, so nothing is done twice or missed. */
export function Handled({ personId }: { personId: string }) {
  const today = useToday();
  const { timezone } = usePeople();
  const [all, setAll] = useState(false);
  const page = useQuery({ queryKey: ['person', personId, 'handled'], queryFn: () => api<HandledPage>(`/people/${personId}/handled`) });
  const data = page.data;
  if (!page.isError && (!data || data.helpers.length < 2)) return null;
  const line = (x: HandledLine, last: boolean) => (
    <RecordRow key={x.id} title={x.title} note={x.note} detail={`${x.by} · ${dayLabel(isoDay(new Date(x.at), timezone), today)}`} href={x.taskId ? `/task/${x.taskId}` : undefined} last={last} />
  );
  const done = data ? (all ? data.done : data.done.slice(0, 3)) : [];
  return (
    <View className="px-5 pt-8">
      <Text accessibilityRole="header" {...section} className="text-start font-bold text-[17px] text-ink">Who’s handling what</Text>
      {page.isError || !data ? <ErrorNote error="Usra couldn’t load this." onRetry={() => page.refetch()} /> : (
        <>
          <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{data.helpers.join(' and ')} can arrange things here, so you can see what the other has done.</Text>
          {data.underWay.length + data.done.length === 0 && <Text className="py-2 text-start font-normal text-[15px] text-ink-2">Nothing in the last 30 days.</Text>}
          {data.underWay.length > 0 && <Text className="pt-3 text-start font-semibold text-sm text-ink-2">Under way</Text>}
          {data.underWay.map((x, i) => line(x, i === data.underWay.length - 1))}
          {done.length > 0 && <Text className="pt-3 text-start font-semibold text-sm text-ink-2">Already handled</Text>}
          {done.map((x, i) => line(x, i === done.length - 1))}
          {data.done.length > 3 && <TextButton label={all ? 'Show fewer' : `Show ${data.done.length - 3} more`} onPress={() => setAll(!all)} />}
        </>
      )}
    </View>
  );
}
