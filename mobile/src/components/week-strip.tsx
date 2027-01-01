import { PressableFeedback } from 'heroui-native';
import { Text, View } from 'react-native';

import type { TimelineItem } from '@/data/live';
import { addDays, dayParts, usePeople } from '@/state/people';

type Props = {
  start: string;
  selected: string;
  today: string;
  itemsOn: (day: string) => TimelineItem[];
  onSelect: (day: string) => void;
};

/** Sunday to Saturday, with a dot for each person who has something that day. */
export function WeekStrip({ start, selected, today, itemsOn, onSelect }: Props) {
  const { look, name } = usePeople();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Day" className="flex-row border-b border-rule px-3 pb-3.5 pt-4">
      {Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((day) => {
        const parts = dayParts(day);
        const isSelected = day === selected;
        const isToday = day === today;
        const owners = [...new Set(itemsOn(day).map((item) => item.who))];
        return (
          <PressableFeedback
            key={day}
            onPress={() => onSelect(day)}
            accessibilityRole="radio"
            accessibilityLabel={[`${parts.long} ${parts.date} ${parts.month}`, ...owners.map((who) => name(who))].join(', ')}
            aria-checked={isSelected}
            className="flex-1 items-center min-h-11 gap-1 py-0.5"
          >
            <Text className="font-semibold text-xs text-ink-3">{parts.short}</Text>
            <View className={`size-9 items-center justify-center rounded-full ${isSelected ? 'bg-wine' : isToday ? 'border-[1.5px] border-wine' : ''}`}>
              <Text className={`font-bold text-[17px] ${isSelected ? 'text-white' : isToday ? 'text-wine' : 'text-ink'}`}>{parts.date}</Text>
            </View>
            <View className="h-[7px] flex-row gap-[3px]">
              {owners.map((who) => <View key={who} className="size-[7px] rounded-full" style={{ backgroundColor: look(who).dot }} />)}
            </View>
          </PressableFeedback>
        );
      })}
    </View>
  );
}
