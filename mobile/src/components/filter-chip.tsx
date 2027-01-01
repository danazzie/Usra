import { PressableFeedback } from 'heroui-native';
import type { ReactNode } from 'react';
import { ScrollView, Text } from 'react-native';

import { Icon, type IconName } from '@/components/icons';
import { colors } from '@/theme/colors';

export function Chip({ label, selected, onPress, count, icon }: { label: string; selected: boolean; onPress: () => void; count?: number; icon?: IconName }) {
  return (
    <PressableFeedback
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
      className={`min-h-10 flex-row items-center justify-center gap-1.5 rounded-full px-4 ${selected ? 'bg-ink' : 'bg-soft'}`}
    >
      {icon && <Icon name={icon} color={selected ? colors.white : colors.ink2} size={16} />}
      <Text className={`font-semibold text-[14.5px] ${selected ? 'text-white' : 'text-ink'}`}>{label}</Text>
      {count !== undefined && <Text className={`font-normal text-[13px] ${selected ? 'text-white opacity-80' : 'text-ink-3'}`}>{count}</Text>}
    </PressableFeedback>
  );
}

export function ChipRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="radiogroup" accessibilityLabel={label}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 20 }}>
      {children}
    </ScrollView>
  );
}
