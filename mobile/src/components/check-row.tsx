import { PressableFeedback } from 'heroui-native';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { Icon } from '@/components/icons';
import { colors } from '@/theme/colors';

/** One thing to tick. `end`: a button of its own beside it. */
export function CheckRow({ on, title, note, onPress, end, struck }: { on: boolean; title: string; note?: string; onPress: () => void; end?: ReactNode; /** Ticked means finished with. */ struck?: boolean }) {
  return (
    <View className="flex-row items-center border-b border-rule">
      <PressableFeedback onPress={onPress} accessibilityRole="checkbox" aria-checked={on} className="min-h-[56px] flex-1 flex-row items-center gap-3 py-3">
        <View className={`size-[26px] items-center justify-center ${on ? 'bg-wine' : 'border-2 border-ink-3'}`} style={{ borderRadius: 7 }}>
          {on && <Icon name="check" color={colors.white} size={16} strokeWidth={2.8} />}
        </View>
        <View className="flex-1">
          <Text className={`text-start font-semibold text-base leading-[21px] ${on && struck ? 'text-ink-2 line-through' : 'text-ink'}`}>{title}</Text>
          {note && <Text className="text-start font-normal text-sm leading-5 text-ink-2">{note}</Text>}
        </View>
      </PressableFeedback>
      {end}
    </View>
  );
}
