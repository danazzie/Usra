import { Image } from 'expo-image';
import { PressableFeedback } from 'heroui-native';
import { ScrollView, Text, View } from 'react-native';

import { usePeople } from '@/state/people';

function Portrait({ who, selected }: { who: string; selected: boolean }) {
  const { look } = usePeople();
  const l = look(who);
  return (
    <View className={`size-[30px] items-center justify-center rounded-full ${selected ? 'bg-ink' : 'bg-white'}`}>
      <View className="size-[26px] overflow-hidden rounded-full" style={{ backgroundColor: l.fill }}>
        <Image source={l.portrait} style={{ width: 26, height: 26, transform: [{ scale: 1.12 }] }} />
      </View>
    </View>
  );
}

/** Everyone, or one person you can see. */
export function MemberFilter({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const { list } = usePeople();
  const options = ['all', ...list.filter((p) => p.canOpen).map((p) => p.id)];
  const { name } = usePeople();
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
              {id === 'all' ? 'Everyone' : name(id)}
            </Text>
          </PressableFeedback>
        );
      })}
    </ScrollView>
  );
}
