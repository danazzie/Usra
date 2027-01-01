import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { familyIllustration } from '@/components/art';
import { DecisionList } from '@/components/decision-list';
import { Icon } from '@/components/icons';
import { Reminders } from '@/components/reminders';
import { ActionButton } from '@/components/screen';
import { Loading } from '@/components/states';
import { TaskNews } from '@/components/task-news';
import { useDecisions, useTasks } from '@/data/decisions';
import { useInbox, waiting as waitingDocs } from '@/state/inbox';
import { clock, useCalendar, usePeople, useToday, useWeekView } from '@/state/people';
import { colors } from '@/theme/colors';
import { section } from '@/theme/web';

/** The Briefing: does anything need me, and is everyone all right? */
export default function TodayScreen() {
  const router = useRouter();
  const { top } = useSafeAreaInsets();
  const inbox = useInbox();
  const { setDay, setFilter } = useWeekView();
  const { me, name } = usePeople();
  const today = useToday();
  const calendar = useCalendar(today, today);

  const decisions = useDecisions();
  const tasks = useTasks();
  // Never say "nothing needs you" before it is known to be true.
  const unknown = !tasks.data || !inbox.data;
  const failed = unknown && (tasks.isError || inbox.isError);
  const todays = calendar.data ?? [];
  const upcoming = todays.filter((i) => !i.past).map((i) => ({
    id: i.id, when: i.time ? clock(i.time) : 'Today', text: `${i.title} · ${name(i.personId)}`,
  }));
  const questions = waitingDocs(inbox.data).length;
  const doneCount = todays.filter((i) => i.status === 'done').length;
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: me.household?.timezone ?? 'Asia/Qatar' }).format(new Date()));
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  const openWeek = () => {
    setDay(today);
    setFilter('all');
    router.push('/week');
  };

  return (
    <View className="flex-1 bg-white">
      <ScrollView contentContainerStyle={{ paddingTop: top + 14, paddingBottom: 20 }} showsVerticalScrollIndicator={false}>
        <View className="px-5">
          <Text className="mb-1 text-start font-normal text-base text-ink-2">{greeting}, {me.user.name ?? 'there'}</Text>
          <Text accessibilityRole="header" className="text-start font-display text-[30px] leading-[36px] tracking-[-0.3px] text-ink">
            {failed && decisions.length === 0 ? 'Usra can’t check right now'
              : unknown && decisions.length === 0 ? 'Checking what needs you…'
              : decisions.length === 0
              ? questions > 0 ? 'Nothing needs your OK' : 'Nothing needs you today'
              : `${decisions.length} ${decisions.length === 1 ? 'thing needs' : 'things need'} your OK`}
          </Text>
        </View>

        {failed && (
          <View className="gap-3 px-5 pt-3">
            <Text accessibilityLiveRegion="polite" className="text-start font-normal text-base leading-[23px] text-ink-2">Something may be waiting for you that isn’t shown here. {(tasks.error ?? inbox.error)?.message}</Text>
            <View className="flex-row"><ActionButton label="Try again" onPress={() => { void tasks.refetch(); void inbox.refetch(); void calendar.refetch(); }} /></View>
          </View>
        )}
        {unknown && !failed && decisions.length === 0 ? <Loading /> : failed && decisions.length === 0 ? null : decisions.length > 0 ? (
          <DecisionList decisions={decisions} onReview={(href) => router.push(href)} />
        ) : (
          <Image
            source={familyIllustration}
            style={{ width: 180, height: 180, marginTop: 20, alignSelf: 'center', borderTopLeftRadius: 90, borderTopRightRadius: 90, borderBottomLeftRadius: 16, borderBottomRightRadius: 16, backgroundColor: colors.artBackground }}
          />
        )}

        {questions > 0 && (
          <PressableFeedback
            onPress={() => router.navigate('/inbox')}
            accessibilityRole="button"
            className="mx-5 mt-3 min-h-12 flex-row items-center gap-2.5 rounded-full bg-soft px-4"
          >
            <Icon name="inbox" color={colors.wine} size={20} />
            <Text className="flex-1 text-start font-semibold text-[15px] text-ink">
              {questions === 1 ? '1 document waits' : `${questions} documents wait`} for you in the Inbox
            </Text>
            <Icon name="chevron" color={colors.ink3} size={16} />
          </PressableFeedback>
        )}

        <TaskNews />

        <Reminders />

        {upcoming.length > 0 && (
          <View className="px-5 pt-8">
            <Text accessibilityRole="header" {...section} className="mb-1 text-start font-bold text-[17px] text-ink">Next today</Text>
            {upcoming.map(({ id, when, text }) => (
              <View key={id} accessible accessibilityLabel={`${when}, ${text}`} className="flex-row gap-3 py-2.5">
                <Text className="w-[78px] text-start font-semibold text-base leading-[22px] text-ink-2">{when}</Text>
                <Text className="flex-1 text-start font-normal text-base leading-[22px] text-ink">{text}</Text>
              </View>
            ))}
          </View>
        )}

        <View className="mx-5 mt-4 flex-row items-center justify-between border-t border-rule pt-2">
          <View className="flex-row items-center gap-2">
            {doneCount > 0 && (
              <>
                <Icon name="check" color={colors.okInk} size={18} strokeWidth={2.4} />
                <Text className="font-normal text-[15px] text-ink-2">{doneCount} {doneCount === 1 ? 'thing' : 'things'} done today</Text>
              </>
            )}
          </View>
          <PressableFeedback onPress={openWeek} accessibilityRole="button" className="min-h-11 flex-row items-center gap-1">
            <Text className="font-semibold text-[15px] text-wine">See week</Text>
            <Icon name="chevron" color={colors.wine} size={16} strokeWidth={2.2} />
          </PressableFeedback>
        </View>
      </ScrollView>

      <View className="mx-5 mb-3 flex-row items-center gap-2 rounded-full bg-soft p-1.5 ps-5">
        <PressableFeedback onPress={() => router.navigate({ pathname: '/usra', params: { focus: String(Date.now()) } })} accessibilityRole="button" className="min-h-11 flex-1 justify-center">
          <Text className="text-start font-normal text-base text-ink-2">Ask Usra or add a document</Text>
        </PressableFeedback>
        <PressableFeedback
          onPress={() => router.push('/voice')}
          accessibilityRole="button"
          accessibilityLabel="Add a voice note"
          className="size-11 items-center justify-center rounded-full bg-white"
        >
          <Icon name="mic" color={colors.wine} />
        </PressableFeedback>
        <PressableFeedback
          onPress={() => router.push('/add')}
          accessibilityRole="button"
          accessibilityLabel="Add a document"
          className="size-11 items-center justify-center rounded-full bg-wine"
        >
          <Icon name="plus" color={colors.white} strokeWidth={2.2} />
        </PressableFeedback>
      </View>
    </View>
  );
}
