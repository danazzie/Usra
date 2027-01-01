import { PressableFeedback } from 'heroui-native';
import { ScrollView, Text, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { usePeople } from '@/state/people';

function Portrait({ who, selected }: { who: string; selected: boolean }) {
  return (
    <View className={`size-[38px] items-center justify-center rounded-full ${selected ? 'bg-ink' : 'bg-white'}`}>
      <Avatar who={who} size={34} />
    </View>
  );
}

/** Everyone, or one person you can see. */
export function MemberFilter({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const { list } = usePeople();
  const options = ['all', ...list.filter((p) => p.canOpen).map((p) => p.id)];
  const { name } = usePeople();
  return (
    <ScrollView horizontal accessibilityRole="radiogroup" accessibilityLabel="Who to show" showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 px-5 pt-3.5">
      {options.map((id) => {
        const selected = id === value;
        return (
          <PressableFeedback
            key={id}
            onPress={() => onChange(id)}
            accessibilityRole="radio"
            aria-checked={selected}
            className={`min-h-11 flex-row items-center gap-[5px] rounded-full ${id === 'all' ? 'px-[15px]' : 'pe-3.5 ps-[3px]'} ${selected ? 'bg-ink' : 'bg-soft'}`}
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
