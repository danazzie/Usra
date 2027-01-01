import { useRouter } from 'expo-router';
import { Button, PressableFeedback } from 'heroui-native';
import type { ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/avatar';
import { Icon } from '@/components/icons';
import { usePeople } from '@/state/people';
import { colors } from '@/theme/colors';

type ScreenProps = {
  children: ReactNode;
  /** For example "2 of 4". */
  step?: string;
  /** Replaces the back button with a close button. */
  onClose?: () => void;
  /** Stays visible below the scrolling content. */
  footer?: ReactNode;
};

/** A screen opened on top of the tabs. */
export function PushedScreen({ children, step, onClose, footer }: ScreenProps) {
  const router = useRouter();
  const { top, bottom } = useSafeAreaInsets();
  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <View className="flex-1 bg-white" style={{ paddingTop: top }}>
      <View className="min-h-12 flex-row items-center justify-between px-2.5">
        <PressableFeedback
          onPress={onClose ?? goBack}
          accessibilityRole="button"
          accessibilityLabel={onClose ? 'Close' : 'Back'}
          className="min-h-11 min-w-11 flex-row items-center gap-0.5 px-2"
        >
          <Icon name={onClose ? 'close' : 'back'} color={colors.wine} />
          {!onClose && <Text className="font-semibold text-base text-wine">Back</Text>}
        </PressableFeedback>
        {step && <Text className="px-2.5 font-semibold text-[13px] text-ink-3">{step}</Text>}
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 28 + (footer ? 0 : bottom) }} showsVerticalScrollIndicator={false}>
        {children}
      </ScrollView>
      {footer && (
        <View className="flex-row gap-2.5 px-5 pt-3" style={{ paddingBottom: Math.max(bottom, 20) }}>{footer}</View>
      )}
    </View>
  );
}

export function Title({ children, note }: { children: ReactNode; note?: string }) {
  return (
    <View className="px-5 pt-1.5">
      <Text accessibilityRole="header" className="text-start font-display text-[30px] leading-[35px] tracking-[-0.3px] text-ink">{children}</Text>
      {note && <Text className="mt-1.5 text-start font-normal text-[15px] leading-[22px] text-ink-2">{note}</Text>}
    </View>
  );
}

export function ForPerson({ who, children }: { who: string; children?: ReactNode }) {
  const { name } = usePeople();
  return (
    <View className="flex-row items-center gap-2 px-5 pb-2 pt-0.5">
      <Avatar who={who} size={26} />
      <Text className="font-semibold text-[13.5px] text-ink-2">For {name(who)}</Text>
      {children}
    </View>
  );
}

export function ActionButton({ label, onPress, quiet, busy }: { label: string; onPress: () => void; quiet?: boolean; /** Working on it: can't be pressed twice. */ busy?: boolean }) {
  return (
    <Button onPress={onPress} isDisabled={busy} className={`min-h-[50px] flex-1 rounded-full px-4 ${quiet ? 'bg-soft-2' : 'bg-wine'}`}>
      <Button.Label numberOfLines={2} className={`text-center font-bold text-[15.5px] ${quiet ? 'text-ink' : 'text-white'}`}>{label}</Button.Label>
    </Button>
  );
}

export function Facts({ rows }: { rows: [label: string, value: string][] }) {
  return (
    <View>
      {rows.map(([label, value]) => (
        <View key={label} className="flex-row border-b border-rule py-[11px]">
          <Text className="w-[86px] text-start font-normal text-[13.5px] leading-5 text-ink-2">{label}</Text>
          <Text className="flex-1 text-start font-semibold text-[14.5px] leading-5 text-ink">{value}</Text>
        </View>
      ))}
    </View>
  );
}
