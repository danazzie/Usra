import { PressableFeedback } from 'heroui-native';
import { Text, View } from 'react-native';

import { itemsFor, monthName, people, todayIndex, week, type Filter } from '@/data/demo';
import { useDemo } from '@/state/demo-state';
import { personColors } from '@/theme/colors';

type Props = { selected: number; filter: Filter; onSelect: (day: number) => void };

export function WeekStrip({ selected, filter, onSelect }: Props) {
  const { approvals } = useDemo();
  return (
    <View className="flex-row border-b border-rule px-3 pb-3.5 pt-4">
      {week.map((day, index) => {
        const isSelected = index === selected;
        const isToday = index === todayIndex;
        const owners = [...new Set(itemsFor(index, filter, approvals).map((item) => item.who))];
        return (
          <PressableFeedback
            key={day.short}
            onPress={() => onSelect(index)}
            accessibilityRole="button"
            accessibilityLabel={[`${day.long} ${day.date} ${monthName}`, ...owners.map((who) => people[who].name)].join(', ')}
            accessibilityState={{ selected: isSelected }}
            className="flex-1 items-center gap-1 py-0.5"
          >
            <Text className="font-semibold text-xs text-ink-3">{day.short}</Text>
            <View
              className={`size-9 items-center justify-center rounded-full ${isSelected ? 'bg-wine' : isToday ? 'border-[1.5px] border-wine' : ''}`}
            >
              <Text className={`font-bold text-[17px] ${isSelected ? 'text-white' : isToday ? 'text-wine' : 'text-ink'}`}>
                {day.date}
              </Text>
            </View>
            <View className="h-[7px] flex-row gap-[3px]">
              {owners.map((who) => (
                <View key={who} className="size-[7px] rounded-full" style={{ backgroundColor: personColors[who].dot }} />
              ))}
            </View>
          </PressableFeedback>
        );
      })}
    </View>
  );
}
