import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { api } from '@/api/client';
import type { AccessPage, AccessPart } from '@/api/types';
import { PushedScreen, Title } from '@/components/screen';
import { TextButton } from '@/components/small-button';
import { ErrorState, InlineError, Loading } from '@/components/states';
import { Tag } from '@/components/status';
import { colors } from '@/theme/colors';
import { section } from '@/theme/web';

const choices: [AccessPart, string, string][] = [
  ['record', 'See the health record', 'Allergies, conditions, medicines, results and calendar'],
  ['documents', 'See documents', 'Letters and reports in the Inbox'],
  ['manage', 'Keep it up to date', 'Add and correct entries and reminders'],
  ['arrange', 'Ask Usra to arrange things', 'Bookings, calls and sending the insurance card, each with an OK'],
  ['approve', 'Say yes to requests', 'Approve what Usra is about to do'],
];

function Member({ page, member }: { page: AccessPage; member: AccessPage['members'][number] }) {
  const client = useQueryClient();
  const [stopping, setStopping] = useState(false);
  const save = useMutation({
    mutationFn: (parts: AccessPart[]) => api(`/people/${page.person.id}/access/${member.userId}`, { method: 'PUT', body: { parts } }),
    onSuccess: () => { setStopping(false); return client.invalidateQueries(); },
  });
  const on = save.isPending ? save.variables : member.parts;
  const toggle = (part: AccessPart) => {
    if (save.isPending) return;
    if (part === 'record' && on.includes('record')) { setStopping(true); return; }   // the record is the base of the rest
    save.mutate(on.includes(part) ? on.filter((p) => p !== part) : [...new Set<AccessPart>(['record', ...on, part])]);
  };
  return (
    <View className="mt-4 bg-soft p-4" style={{ borderRadius: 22 }}>
      <View className="flex-row items-center justify-between gap-3">
        <Text accessibilityRole="header" {...section} className="flex-1 text-start font-bold text-[17px] text-ink">{member.name}</Text>
        {member.startedPlan && <Tag tone="soft" text="Started the plan" />}
      </View>
      {on.length === 0 && <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">Can’t see anything of {page.person.relation === 'self' ? 'yours' : `${page.person.name}’s`} now.</Text>}
      {choices.map(([part, label, note]) => (
        <View key={part} className="min-h-[60px] flex-row items-center gap-3 border-b border-rule py-2.5">
          <Pressable onPress={() => toggle(part)} accessible={false} tabIndex={-1} className="min-h-11 flex-1 justify-center">
            <Text className="text-start font-semibold text-[15.5px] text-ink">{label}</Text>
            <Text className="text-start font-normal text-sm leading-5 text-ink-2">{note}</Text>
          </Pressable>
          <Switch
            value={on.includes(part)}
            onValueChange={() => toggle(part)}
            accessibilityLabel={`${member.name}: ${label}`}
            trackColor={{ true: colors.wine, false: '#CFC4C0' }}
            thumbColor={colors.white}
            {...{ activeThumbColor: colors.white }}
          />
        </View>
      ))}
      {stopping ? (
        <View accessibilityLiveRegion="polite" className="pt-3">
          <Text className="text-start font-semibold text-[15px] leading-[21px] text-ink">Stop sharing everything with {member.name}? It takes effect at once. You can share again later.</Text>
          <View className="flex-row gap-5">
            <TextButton label={save.isPending ? 'Stopping…' : 'Stop sharing'} onPress={() => save.mutate([])} />
            <TextButton label="Keep sharing" onPress={() => setStopping(false)} />
          </View>
        </View>
      ) : on.length > 0 && <View className="pt-1"><TextButton label="Stop sharing everything" onPress={() => setStopping(true)} /></View>}
      <InlineError error={save.error} />
    </View>
  );
}

/** PR2-PR4: who is in the plan, what each may see or do, and taking it back. */
export default function AccessScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const page = useQuery({ queryKey: ['person', id, 'access'], queryFn: () => api<AccessPage>(`/people/${id}/access`) });
  if (page.isPending) return <PushedScreen><Loading /></PushedScreen>;
  if (page.isError) return <ErrorState error={page.error} onRetry={() => page.refetch()} />;
  const { person, members } = page.data;
  const others = members.filter((m) => !m.you);
  return (
    <PushedScreen>
      <Title note={person.relation === 'self'
        ? 'Your record is yours. Starting or paying for the plan gives nobody a look at it.'
        : `You look after ${person.name}’s record, so you decide who else sees it.`}>
        {person.relation === 'self' ? 'Who can see my record' : `Who can see ${person.name}’s record`}
      </Title>
      <View className="px-5 pt-3">
        {others.length === 0 && <Text className="pt-3 text-start font-normal text-[15px] leading-[22px] text-ink-2">Nobody else is in your family plan.</Text>}
        {others.map((m) => <Member key={m.userId} page={page.data} member={m} />)}
        <Text className="pt-5 text-start font-normal text-sm leading-5 text-ink-2">Every change is kept in the activity list.</Text>
      </View>
    </PushedScreen>
  );
}
