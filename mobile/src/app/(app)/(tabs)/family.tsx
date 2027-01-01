import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { PressableFeedback } from 'heroui-native';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { api } from '@/api/client';
import { Avatar } from '@/components/avatar';
import { Icon } from '@/components/icons';
import { RecordRow } from '@/components/record-row';
import { Title } from '@/components/screen';
import { InlineError } from '@/components/states';
import { Tag } from '@/components/status';
import { useDecisions } from '@/data/decisions';
import { useInbox } from '@/state/inbox';
import { addDays, clock, dayLabel, useCalendar, usePeople, useToday } from '@/state/people';
import { useSession } from '@/state/session';
import { colors } from '@/theme/colors';
import { section } from '@/theme/web';

/** Milestone 7: the fictional demo family starts over (Mac only, when the server allows it). */
function DemoReset() {
  const router = useRouter();
  const client = useQueryClient();
  const [asking, setAsking] = useState(false);
  const demo = useQuery({ queryKey: ['demo'], queryFn: () => api<{ canReset: boolean }>('/demo') });
  const reset = useMutation({
    mutationFn: () => api('/demo/reset', { body: {} }),
    onSuccess: async () => { setAsking(false); await client.invalidateQueries(); router.replace('/'); },
  });
  if (!demo.data?.canReset) return null;
  return (
    <View className="mt-6 gap-2 border-t border-rule pt-4">
      <Text className="text-start font-bold text-[15px] text-ink">Demo family</Text>
      {asking ? (
        <>
          <Text className="text-start font-normal text-sm leading-5 text-ink-2">
            Everything goes back to the start: documents you added, chats, bookings and reminders. This can’t be undone.
          </Text>
          <View className="flex-row gap-4">
            <PressableFeedback onPress={() => setAsking(false)} accessibilityRole="button" className="min-h-11 justify-center">
              <Text className="font-semibold text-[15px] text-ink-2">Keep it</Text>
            </PressableFeedback>
            <PressableFeedback onPress={() => reset.mutate()} isDisabled={reset.isPending} accessibilityRole="button" className="min-h-11 justify-center">
              <Text className="font-bold text-[15px] text-wine">{reset.isPending ? 'Starting again…' : 'Start again'}</Text>
            </PressableFeedback>
          </View>
          <InlineError error={reset.error} />
        </>
      ) : (
        <PressableFeedback onPress={() => setAsking(true)} accessibilityRole="button" className="min-h-11 justify-center">
          <Text className="text-start font-semibold text-[15px] text-wine">Start the demo again</Text>
        </PressableFeedback>
      )}
    </View>
  );
}

/** HR1: everyone in the family, and what comes next for each. */
export default function FamilyScreen() {
  const router = useRouter();
  const { top } = useSafeAreaInsets();
  const { list, same, me } = usePeople();
  const { signOut } = useSession();
  const decisions = useDecisions();
  const inbox = useInbox();
  const today = useToday();
  const calendar = useCalendar(today, addDays(today, 13));
  // HR11: the family's documents in one place, newest first.
  const recent = (inbox.data ?? []).filter((d) => d.state === 'filed').slice(0, 6);

  const summary = (id: string) => {
    const decision = decisions.find((d) => same(d.who, id));
    if (decision) return { needsOk: true, text: decision.topic };
    const next = calendar.data?.find((i) => i.personId === id && !i.past);
    if (!calendar.data) return { needsOk: false, text: calendar.isError ? 'Usra couldn’t load the calendar' : 'Checking the calendar…' };
    return { needsOk: false, text: next ? `${next.title} · ${dayLabel(next.date, today)}${next.time ? `, ${clock(next.time)}` : ''}` : 'Nothing planned in the next two weeks' };
  };

  return (
    <ScrollView className="flex-1 bg-white" contentContainerStyle={{ paddingTop: top + 14, paddingBottom: 28 }} showsVerticalScrollIndicator={false}>
      <Title note="Each person's health details, appointments and documents.">{me.household?.name ?? 'Family'}</Title>
      <View className="gap-3 px-5 pt-5">
        {list.map((person) => {
          const { needsOk, text } = person.canOpen ? summary(person.id) : { needsOk: false, text: 'In your plan. Their record is private.' };
          const body = (
            <>
              <Avatar who={person.id} size={56} />
              <View className="flex-1">
                <Text className="text-start font-bold text-[17px] leading-[22px] text-ink">{person.name}</Text>
                <Text className="text-start font-normal text-sm leading-5 text-ink-2">{person.label}</Text>
                <Text className="mt-1 text-start font-semibold text-[15px] leading-[21px] text-ink">{text}</Text>
                {needsOk && <View className="mt-1.5 flex-row"><Tag tone="need" text="Needs your OK" /></View>}
              </View>
              {person.canOpen && <Icon name="chevron" color={colors.ink3} size={18} />}
            </>
          );
          return person.canOpen ? (
            <PressableFeedback
              key={person.id}
              onPress={() => router.push(`/person/${person.id}`)}
              accessibilityRole="button"
              accessibilityLabel={`${person.name}, ${person.label}. ${needsOk ? 'Needs your OK: ' : ''}${text}`}
              className="flex-row items-center gap-3.5 bg-soft p-4"
              style={{ borderRadius: 22 }}
            >
              {body}
            </PressableFeedback>
          ) : (
            <View key={person.id} accessible className="flex-row items-center gap-3.5 bg-soft p-4 opacity-80" style={{ borderRadius: 22 }}>{body}</View>
          );
        })}
      </View>

      {recent.length > 0 && (
        <View className="px-5 pt-8">
          <Text accessibilityRole="header" {...section} className="mb-1 text-start font-bold text-[17px] text-ink">Recent documents</Text>
          {recent.map((d, index) => (
            <RecordRow
              key={d.id}
              title={d.title}
              note={`${list.find((p) => p.id === d.personId)?.name ?? 'Not filed yet'} · added ${dayLabel(d.addedOn, today) === 'Today' ? 'today' : dayLabel(d.addedOn, today)}`}
              href={`/document/${d.id}`}
              last={index === recent.length - 1}
            />
          ))}
        </View>
      )}

      <View className="px-5 pt-10">
        <Text className="text-start font-normal text-sm text-ink-2">Signed in as {me.user.email}</Text>
        <PressableFeedback onPress={signOut} accessibilityRole="button" className="min-h-11 justify-center">
          <Text className="text-start font-semibold text-[15px] text-wine">Sign out</Text>
        </PressableFeedback>
        <DemoReset />
      </View>
    </ScrollView>
  );
}
