import { Image } from 'expo-image';
import { PressableFeedback } from 'heroui-native';
import { ScrollView, Text, View } from 'react-native';

import { portraits } from '@/components/art';
import { people, personIds, type Filter, type PersonId } from '@/data/demo';
import { personColors } from '@/theme/colors';

function Portrait({ who, selected }: { who: PersonId; selected: boolean }) {
  return (
    <View className={`size-[30px] items-center justify-center rounded-full ${selected ? 'bg-ink' : 'bg-white'}`}>
      <View className="size-[26px] overflow-hidden rounded-full" style={{ backgroundColor: personColors[who].fill }}>
        <Image source={portraits[who]} style={{ width: 26, height: 26, transform: [{ scale: 1.12 }] }} />
      </View>
    </View>
  );
}

export function MemberFilter({ value, onChange }: { value: Filter; onChange: (next: Filter) => void }) {
  const options: Filter[] = ['all', ...personIds];
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 px-5 pt-3.5">
      {options.map((id) => {
        const selected = id === value;
        return (
          <PressableFeedback
            key={id}
            onPress={() => onChange(id)}
            hitSlop={{ top: 4, bottom: 4 }}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            className={`min-h-9 flex-row items-center gap-[5px] rounded-full ${id === 'all' ? 'px-[15px]' : 'pe-3.5 ps-[3px]'} ${selected ? 'bg-ink' : 'bg-soft'}`}
          >
            {id !== 'all' && <Portrait who={id} selected={selected} />}
            <Text className={`font-semibold text-sm ${selected ? 'text-white' : 'text-ink-2'}`}>
              {id === 'all' ? 'Everyone' : people[id].name}
            </Text>
          </PressableFeedback>
        );
      })}
    </ScrollView>
  );
}
