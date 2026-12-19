import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { familyIllustration } from '@/components/art';
import { DecisionList } from '@/components/decision-list';
import { Icon } from '@/components/icons';
import { pendingDecisions } from '@/data/decisions';
import { comingUpToday, countDoneToday, todayIndex, userName } from '@/data/demo';
import { countQuestions } from '@/data/documents';
import { useDemo } from '@/state/demo-state';
import { colors } from '@/theme/colors';

/** The Briefing: does anything need me, and is everyone all right? */
export default function TodayScreen() {
  const router = useRouter();
  const { top } = useSafeAreaInsets();
  const { approvals, documents, setDay, setFilter } = useDemo();

  const decisions = pendingDecisions(approvals);
  const upcoming = comingUpToday(approvals);
  const questions = countQuestions(documents);
  const doneCount = countDoneToday(approvals);

  const openWeek = () => {
    setDay(todayIndex);
    setFilter('all');
    router.push('/week');
  };

  return (
    <View className="flex-1 bg-white">
      <ScrollView contentContainerStyle={{ paddingTop: top + 14, paddingBottom: 20 }} showsVerticalScrollIndicator={false}>
        <View className="px-5">
          <Text className="mb-1 text-start font-normal text-base text-ink-2">Good morning, {userName}</Text>
          <Text accessibilityRole="header" className="text-start font-display text-[30px] leading-[36px] tracking-[-0.3px] text-ink">
            {decisions.length === 0
              ? questions > 0 ? 'Nothing needs your OK' : 'Nothing needs you today'
              : `${decisions.length} ${decisions.length === 1 ? 'thing needs' : 'things need'} your OK`}
          </Text>
        </View>

        {decisions.length > 0 ? (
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
              {questions === 1 ? '1 question' : `${questions} questions`} in your Inbox
            </Text>
            <Icon name="chevron" color={colors.ink3} size={16} />
          </PressableFeedback>
        )}

        {upcoming.length > 0 && (
          <View className="px-5 pt-8">
            <Text accessibilityRole="header" className="mb-1 text-start font-bold text-[17px] text-ink">Next today</Text>
            {upcoming.map(({ id, when, text }) => (
              <View key={id} accessible accessibilityLabel={`${when}, ${text}`} className="flex-row gap-3 py-2.5">
                <Text className="w-[68px] text-start font-semibold text-base leading-[22px] text-ink-2">{when}</Text>
                <Text className="flex-1 text-start font-normal text-base leading-[22px] text-ink">{text}</Text>
              </View>
            ))}
          </View>
        )}

        <View className="mx-5 mt-4 flex-row items-center justify-between border-t border-rule pt-2">
          <View className="flex-row items-center gap-2">
            <Icon name="check" color={colors.okInk} size={18} strokeWidth={2.4} />
            <Text className="font-normal text-[15px] text-ink-2">{doneCount} {doneCount === 1 ? 'thing' : 'things'} done today</Text>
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
