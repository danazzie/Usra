import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';

import { familyIllustration } from '@/components/art';
import { MemberFilter } from '@/components/member-filter';
import { PushedScreen, Title } from '@/components/screen';
import { Timeline } from '@/components/timeline';
import { WeekStrip } from '@/components/week-strip';
import { itemsFor, monthName, people, week } from '@/data/demo';
import { useDemo } from '@/state/demo-state';
import { colors } from '@/theme/colors';

export default function WeekScreen() {
  const router = useRouter();
  const { approvals, day, setDay, filter, setFilter } = useDemo();
  const items = itemsFor(day, filter, approvals);

  return (
    <PushedScreen>
      <Title>{`${week[day].long} ${week[day].date} ${monthName}`}</Title>
      <MemberFilter value={filter} onChange={setFilter} />
      <WeekStrip selected={day} filter={filter} onSelect={setDay} />
      {items.length > 0 ? (
        <Timeline items={items} onOpen={(href) => router.push(href)} />
      ) : (
        <View className="items-center gap-2.5 px-5 pt-[26px]">
          <Image
            source={familyIllustration}
            style={{ width: 150, height: 150, borderTopLeftRadius: 75, borderTopRightRadius: 75, borderBottomLeftRadius: 14, borderBottomRightRadius: 14, backgroundColor: colors.artBackground }}
          />
          <Text className="text-center font-normal text-[15px] text-ink-2">
            Nothing planned for {filter === 'all' ? 'the family' : people[filter].name}.
          </Text>
        </View>
      )}
    </PushedScreen>
  );
}
