import { Image } from 'expo-image';
import { useRouter, type Href } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { Text, View } from 'react-native';

import { familyIllustration } from '@/components/art';
import { Icon } from '@/components/icons';
import { MemberFilter } from '@/components/member-filter';
import { PushedScreen, Title } from '@/components/screen';
import { TextButton } from '@/components/small-button';
import { InlineError, Loading } from '@/components/states';
import { Timeline } from '@/components/timeline';
import { WeekStrip } from '@/components/week-strip';
import { fromCalendar } from '@/data/live';
import { addDays, dayParts, useCalendar, usePeople, useToday, useWeekView, weekStart } from '@/state/people';
import { colors } from '@/theme/colors';

/** TD4: the week for me, my child and anyone who shares with me. */
export default function WeekScreen() {
  const router = useRouter();
  const today = useToday();
  const { day: chosen, setDay, filter, setFilter } = useWeekView();
  const { name } = usePeople();
  const day = chosen ?? today;
  const start = weekStart(day);
  const calendar = useCalendar(start, addDays(start, 6));

  const all = (calendar.data ?? []).map((item) => ({ day: item.date, row: fromCalendar(item, name(item.personId)) }));
  const itemsOn = (d: string) => all.filter((x) => x.day === d && (filter === 'all' || x.row.who === filter)).map((x) => x.row);
  const items = itemsOn(day);
  const parts = dayParts(day);

  return (
    <PushedScreen>
      <Title>{`${parts.long} ${parts.date} ${parts.month}`}</Title>
      <MemberFilter value={filter} onChange={setFilter} />
      <View className="flex-row items-center justify-between px-5 pt-3">
        <PressableFeedback onPress={() => setDay(addDays(start, -7))} accessibilityRole="button" accessibilityLabel="Previous week" className="min-h-11 min-w-11 flex-row items-center gap-1">
          <Icon name="back" color={colors.wine} size={16} strokeWidth={2.2} /><Text className="font-semibold text-[15px] text-wine">Previous</Text>
        </PressableFeedback>
        {day !== today && <TextButton label="Today" onPress={() => setDay(today)} />}
        <PressableFeedback onPress={() => setDay(addDays(start, 7))} accessibilityRole="button" accessibilityLabel="Next week" className="min-h-11 min-w-11 flex-row items-center justify-end gap-1">
          <Text className="font-semibold text-[15px] text-wine">Next</Text><Icon name="chevron" color={colors.wine} size={16} strokeWidth={2.2} />
        </PressableFeedback>
      </View>
      <WeekStrip start={start} selected={day} today={today} itemsOn={itemsOn} onSelect={setDay} />
      {calendar.isPending ? <Loading /> : calendar.isError ? <View className="px-5"><InlineError error={calendar.error} /></View> : items.length > 0 ? (
        <Timeline items={items} onOpen={(href: Href) => router.push(href)} />
      ) : (
        <View className="items-center gap-2.5 px-5 pt-[26px]">
          <Image
            source={familyIllustration}
            style={{ width: 150, height: 150, borderTopLeftRadius: 75, borderTopRightRadius: 75, borderBottomLeftRadius: 14, borderBottomRightRadius: 14, backgroundColor: colors.artBackground }}
          />
          <Text className="text-center font-normal text-[15px] text-ink-2">
            Nothing planned for {filter === 'all' ? 'the family' : name(filter)}.
          </Text>
        </View>
      )}
      <PressableFeedback
        onPress={() => router.push({ pathname: '/event/new', params: { date: day, ...(filter === 'all' ? {} : { person: filter }) } })}
        accessibilityRole="button"
        className="mx-5 mt-5 min-h-12 flex-row items-center gap-2"
      >
        <Icon name="plus" color={colors.wine} size={18} strokeWidth={2.2} />
        <Text className="font-bold text-[15px] text-wine">Add to the calendar</Text>
      </PressableFeedback>
    </PushedScreen>
  );
}
