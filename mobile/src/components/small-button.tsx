import { PressableFeedback } from 'heroui-native';
import { Text } from 'react-native';

import { Icon, type IconName } from '@/components/icons';
import { colors } from '@/theme/colors';

/** A quiet action in text, tall enough to tap. */
export function TextButton({ label, onPress, icon, hint }: { label: string; onPress: () => void; icon?: IconName; hint?: string }) {
  return (
    <PressableFeedback onPress={onPress} accessibilityRole="button" accessibilityLabel={hint} className="min-h-11 flex-row items-center gap-2 self-start">
      {icon && <Icon name={icon} color={colors.wine} size={18} strokeWidth={2.2} />}
      <Text className="font-bold text-[15px] text-wine">{label}</Text>
    </PressableFeedback>
  );
}

/** One choice out of a few, as a pill. */
export function Pill({ label, selected, onPress, role = 'radio', white }: { label: string; selected: boolean; onPress: () => void; role?: 'radio' | 'button'; /** On a tinted card. */ white?: boolean }) {
  return (
    <PressableFeedback
      onPress={onPress}
      accessibilityRole={role}
      accessibilityState={role === 'radio' ? { checked: selected } : undefined}
      className={`min-h-11 justify-center rounded-full px-4 ${selected ? 'bg-ink' : white ? 'bg-white' : 'bg-soft'}`}
    >
      <Text className={`font-semibold text-[14.5px] ${selected ? 'text-white' : 'text-ink'}`}>{label}</Text>
    </PressableFeedback>
  );
}
