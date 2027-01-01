import { useLocalSearchParams, useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { EventForm } from '@/components/event-form';
import { PushedScreen, Title } from '@/components/screen';
import { usePeople, useWeekView } from '@/state/people';

/** TD5: add an appointment that has no letter. */
export default function NewEventScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ person?: string; date?: string }>();
  const { list } = usePeople();
  const { setDay } = useWeekView();
  const people = list.filter((p) => p.scopes.includes('all') || p.scopes.includes('manage_timeline'));
  const [who, setWho] = useState<string | undefined>(people.find((p) => p.id === params.person)?.id);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/week'));
  return (
    <PushedScreen onClose={close}>
      <Title note="For something you already booked yourself. Usra doesn’t contact anyone.">Add to the calendar</Title>
      <Text className="px-5 pt-5 text-start font-semibold text-[14px] text-ink-2">Who is it for?</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Who is it for?" className="flex-row flex-wrap gap-2 px-5 pt-1.5">
        {people.map((p) => (
          <PressableFeedback
            key={p.id}
            onPress={() => setWho(p.id)}
            accessibilityRole="radio"
            aria-checked={p.id === who}
            className={`min-h-11 flex-row items-center gap-2 rounded-full pe-4 ps-1.5 ${p.id === who ? 'bg-wine' : 'bg-soft'}`}
          >
            <Avatar who={p.id} size={32} />
            <Text className={`font-semibold text-[15px] ${p.id === who ? 'text-white' : 'text-ink'}`}>{p.name}</Text>
          </PressableFeedback>
        ))}
      </View>
      <EventForm personId={who} startDate={params.date} onDone={(day) => { if (day) setDay(day); close(); }} />
    </PushedScreen>
  );
}
