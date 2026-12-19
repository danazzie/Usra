import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useEffect, useRef, type ReactNode } from 'react';
import { ScrollView, Text, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { careArt } from '@/components/art';
import { AskUsra } from '@/components/ask-usra';
import { DecisionList } from '@/components/decision-list';
import { Icon, UsraMark } from '@/components/icons';
import { Title } from '@/components/screen';
import { StatusLine } from '@/components/status';
import { ownerName } from '@/components/owner-chips';
import { pendingDecisions } from '@/data/decisions';
import { dentists, week, type ArtId, type PersonId } from '@/data/demo';
import { useDemo } from '@/state/demo-state';
import { colors, personColors } from '@/theme/colors';

type Task = { title: string; note: string; who: PersonId; art: ArtId; href?: Href; status?: ReactNode };

function TaskRow({ task, last }: { task: Task; last: boolean }) {
  const router = useRouter();
  const { title, note, who, art, href, status } = task;
  const content = (
    <>
      <View className="size-11 overflow-hidden" style={{ borderRadius: 14, backgroundColor: personColors[who].fill }}>
        <Image source={careArt[art]} style={{ width: 44, height: 44 }} />
      </View>
      <View className="flex-1">
        <Text className="text-start font-bold text-[15.5px] leading-5 text-ink">{title}</Text>
        <Text className="mt-[3px] text-start font-normal text-[13.5px] leading-[19px] text-ink-2">{note}</Text>
        {status && <View className="mt-[7px] flex-row">{status}</View>}
      </View>
      {href && <Icon name="chevron" color={colors.ink3} size={18} />}
    </>
  );
  const className = `flex-row items-center gap-3 py-3.5 ${last ? '' : 'border-b border-rule'}`;
  return href ? (
    <PressableFeedback onPress={() => router.push(href)} accessibilityRole="button" className={className}>{content}</PressableFeedback>
  ) : (
    <View className={className}>{content}</View>
  );
}

function Section({ title, tasks }: { title: string; tasks: Task[] }) {
  if (tasks.length === 0) return null;
  return (
    <View className="px-5 pt-6">
      <Text accessibilityRole="header" className="mb-2 text-start font-bold text-[17px] text-ink">{title}</Text>
      {tasks.map((task, index) => <TaskRow key={task.title} task={task} last={index === tasks.length - 1} />)}
    </View>
  );
}

export default function UsraScreen() {
  const router = useRouter();
  const { top } = useSafeAreaInsets();
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const scroll = useRef<ScrollViewInstance>(null);
  const { approvals, documents } = useDemo();
  const dentist = dentists[approvals.dentist];

  const lenses: Task = {
    title: 'Contact lenses for Sara', note: 'WhatsApp · Corniche Optics', who: 'sara', art: 'lens', href: '/task/lenses',
    status: {
      waiting: undefined,
      sent: <StatusLine status={{ kind: 'waiting', text: 'Waiting for the insurer' }} />,
      declined: <StatusLine status={{ kind: 'text', text: 'You said no. Nothing was sent.' }} />,
    }[approvals.insuranceCard],
  };
  const dental: Task = {
    title: 'Dental check-up for Omar', note: `Booked · ${dentist.name}, ${week[dentist.day].short} ${dentist.time}`, who: 'omar', art: 'tooth', href: '/booking/done',
  };
  const hearing: Task = {
    title: 'Hearing aid service for Mama', note: 'Phone call · Pearl Hearing Care', who: 'mama', art: 'ear', href: '/task/hearing',
    status: approvals.hearingCallStopped
      ? <StatusLine status={{ kind: 'text', text: 'You stopped this call' }} />
      : <StatusLine status={{ kind: 'waiting', text: 'Scheduled for 11:00' }} />,
  };

  const decisions = pendingDecisions(approvals);
  const inProgress = [...(approvals.insuranceCard === 'sent' ? [lenses] : []), ...(approvals.hearingCallStopped ? [] : [hearing])];
  const stopped = [...(approvals.insuranceCard === 'declined' ? [lenses] : []), ...(approvals.hearingCallStopped ? [hearing] : [])];
  const done: Task[] = [
    ...(approvals.dentalBooked ? [dental] : []),
    ...documents.flatMap((d): Task[] =>
      d.sample && d.owner
        ? [{
            title: `${d.title} filed`,
            note: `${ownerName(d.owner)} · ${d.onCalendar ? 'added to Wednesday' : 'today'}`,
            who: d.owner === 'family' ? 'sara' : d.owner,
            art: d.art ?? 'letter',
            href: `/document/${d.id}`,
          }]
        : [],
    ),
    { title: "Mama's tablets reordered", note: 'Monthly refill you approved · this morning', who: 'mama', art: 'pills' },
    { title: "Omar's vaccination card filed", note: 'From a photo · Sunday', who: 'omar', art: 'letter' },
  ];

  const activeCount = decisions.length + inProgress.length;

  // Coming from Today's ask bar: show the ask box even if the tab was scrolled down.
  useEffect(() => {
    if (focus) scroll.current?.scrollTo({ y: 0, animated: false });
  }, [focus]);

  return (
    <ScrollView
      ref={scroll}
      className="flex-1 bg-white"
      contentContainerStyle={{ paddingTop: top + 6, paddingBottom: 28 }}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <View className="flex-row items-center gap-1 px-3.5">
        <UsraMark size={40} />
        <Text accessibilityLanguage="ar" className="text-lg text-ink-2">أسرة</Text>
      </View>
      <Title note="Tell me what your family needs. I prepare the steps and ask for your OK first.">Ask Usra</Title>
      <AskUsra focusKey={focus} />

      <View className="flex-row items-baseline justify-between px-5 pt-9">
        <Text accessibilityRole="header" className="text-start font-display text-[22px] leading-7 text-ink">Usra is handling</Text>
        <Text className="font-semibold text-sm text-ink-2">{activeCount} active</Text>
      </View>
      {decisions.length > 0 && (
        <View className="pt-4">
          <Text accessibilityRole="header" className="px-5 text-start font-bold text-[17px] text-ink">Needs your OK</Text>
          <View className="-mt-2"><DecisionList showChannel decisions={decisions} onReview={(href) => router.push(href)} /></View>
        </View>
      )}
      <Section title="In progress" tasks={inProgress} />
      <Section title="Stopped by you" tasks={stopped} />
      <Section title="Done this week" tasks={done} />
    </ScrollView>
  );
}
