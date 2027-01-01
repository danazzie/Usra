import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useEffect, useRef, type ReactNode } from 'react';
import { ScrollView, Text, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { api } from '@/api/client';
import type { Delivery, HandlingItem, TaskSummary } from '@/api/types';
import { careArt } from '@/components/art';
import { Avatar } from '@/components/avatar';
import { AskUsra } from '@/components/ask-usra';
import { DecisionList } from '@/components/decision-list';
import { Icon, UsraMark } from '@/components/icons';
import { Title } from '@/components/screen';
import { InlineError } from '@/components/states';
import { StatusLine } from '@/components/status';
import { useDecisions, useTasks } from '@/data/decisions';
import type { ArtId, PersonId } from '@/data/demo';
import { colors, personColors } from '@/theme/colors';
import { section } from '@/theme/web';

type Task = { title: string; note: string; who: PersonId; art: ArtId; href?: Href; status?: ReactNode; personId?: string | null };

function TaskRow({ task, last }: { task: Task; last: boolean }) {
  const router = useRouter();
  const { title, note, who, art, href, status } = task;
  const content = (
    <>
      {task.personId !== undefined ? (
        task.personId ? <Avatar who={task.personId} size={44} /> : <View className="size-11 items-center justify-center bg-soft" style={{ borderRadius: 14 }}><Icon name="doc" color={colors.wine} /></View>
      ) : (
        <View className="size-11 overflow-hidden" style={{ borderRadius: 14, backgroundColor: personColors[who].fill }}>
          <Image source={careArt[art]} style={{ width: 44, height: 44 }} />
        </View>
      )}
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
      <Text accessibilityRole="header" {...section} className="mb-2 text-start font-bold text-[17px] text-ink">{title}</Text>
      {tasks.map((task, index) => <TaskRow key={`${task.title}-${index}`} task={task} last={index === tasks.length - 1} />)}
    </View>
  );
}

const artFor = (title: string): ArtId => (/dent|teeth/i.test(title) ? 'tooth' : /lens|eye/i.test(title) ? 'lens' : /hearing|ear/i.test(title) ? 'ear' : 'letter');

function taskRow(t: TaskSummary): Task {
  const status = t.group === 'in_progress' ? <StatusLine status={{ kind: 'waiting', text: t.note }} />
    : t.group === 'done' ? <StatusLine status={{ kind: 'done', text: 'Done' }} />
    : t.group === 'stopped' ? <StatusLine status={{ kind: 'text', text: t.note }} /> : undefined;
  return {
    title: t.title, note: t.group === 'done' ? t.note : [t.channel, t.counterparty?.replace(' (demo)', '')].filter(Boolean).join(' · '),
    who: 'sara', art: artFor(t.title), href: `/task/${t.id}` as Href, personId: t.personId, status,
  };
}

type DeliveryRow = Task & { delivered: boolean };
function deliveryRow(d: Delivery): DeliveryRow {
  const delivered = d.status === 'delivered';
  return {
    title: `${d.title} for ${d.personName}`,
    note: `${d.from.replace(' (demo)', '')}${d.orderRef ? ` · Order ${d.orderRef}` : ''} · ${d.window}`,
    who: 'sara', art: 'letter', personId: d.personId, delivered,
    status: delivered ? <StatusLine status={{ kind: 'done', text: 'Delivered' }} />
      : d.status === 'problem' ? <StatusLine status={{ kind: 'text', text: d.statusText }} />
      : <StatusLine status={{ kind: d.status === 'on_the_way' ? 'live' : 'waiting', text: `${d.statusText} · step ${d.steps.filter((s) => s.done).length} of 4` }} />,
  };
}

export default function UsraScreen() {
  const router = useRouter();
  const { top } = useSafeAreaInsets();
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const scroll = useRef<ScrollViewInstance>(null);
  // US6: what Usra is keeping an eye on, from the real record.
  const handling = useQuery({ queryKey: ['inbox', 'handling'], queryFn: () => api<{ items: HandlingItem[] }>('/chat/handling'), refetchInterval: 5000 });
  const real = (group: HandlingItem['group']): Task[] => (handling.data?.items ?? []).filter((i) => i.group === group)
    .map((i) => ({ title: i.title, note: i.note, who: 'sara', art: 'letter', href: i.href as Href, personId: i.personId }));
  // AP / BK / MS5: tasks Usra is doing, and orders on their way.
  const tasks = useTasks();
  const decisions = useDecisions();
  const of = (group: TaskSummary['group']): Task[] => (tasks.data?.tasks ?? []).filter((t) => t.group === group).map(taskRow);
  const deliveries = (tasks.data?.deliveries ?? []).map(deliveryRow);

  const needsYou = real('needs_you');
  const watching = real('watching');
  const inProgressAll = [...of('in_progress'), ...deliveries.filter((d) => !d.delivered), ...real('in_progress')];
  const later = of('later');
  const stopped = of('stopped');
  const done = [...of('done'), ...deliveries.filter((d) => d.delivered)];
  const activeCount = decisions.length + needsYou.length + inProgressAll.length + later.length + watching.length;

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
      <Title note="Ask about appointments, documents, medicines or vaccinations. I answer from your family’s record.">Ask Usra</Title>
      <AskUsra focusKey={focus} />

      <View className="flex-row items-baseline justify-between px-5 pt-9">
        <Text accessibilityRole="header" {...section} className="text-start font-display text-[22px] leading-7 text-ink">Usra is handling</Text>
        {tasks.data && handling.data && <Text className="font-semibold text-sm text-ink-2">{activeCount} active</Text>}
      </View>
      {((tasks.isError && !tasks.data) || (handling.isError && !handling.data)) && <View className="px-5"><InlineError error="Usra couldn’t load all of this. Something may be waiting for you. It will try again by itself." /></View>}
      {decisions.length > 0 && (
        <View className="pt-4">
          <Text accessibilityRole="header" {...section} className="px-5 text-start font-bold text-[17px] text-ink">Needs your OK</Text>
          <View className="-mt-2"><DecisionList showChannel decisions={decisions} onReview={(href) => router.push(href)} /></View>
        </View>
      )}
      <Section title="Documents to check" tasks={needsYou} />
      <Section title="In progress" tasks={inProgressAll} />
      <Section title="You said later" tasks={later} />
      <Section title="Keeping an eye on" tasks={watching} />
      <Section title="Stopped by you" tasks={stopped} />
      <Section title="Done this week" tasks={done} />
    </ScrollView>
  );
}
