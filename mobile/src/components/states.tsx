import { ActivityIndicator, Text, View } from 'react-native';

import { ActionButton } from '@/components/screen';
import { TextButton } from '@/components/small-button';
import { colors } from '@/theme/colors';

export function Loading() {
  return <View className="items-center py-10"><ActivityIndicator color={colors.wine} /></View>;
}

/** Plain words about what went wrong, and a way to try again. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : 'Something went wrong.';
  return (
    <View className="flex-1 justify-center bg-white px-6">
      <Text accessibilityRole="header" className="mb-2 text-start font-display text-[26px] text-ink">Usra can’t load this</Text>
      <Text className="mb-6 text-start font-normal text-base leading-[22px] text-ink-2">{message}</Text>
      {onRetry && <View className="flex-row"><ActionButton label="Try again" onPress={onRetry} /></View>}
    </View>
  );
}

/** A small part of a screen that didn't load, with a way to try again. */
export function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return <View><InlineError error={error} />{onRetry && <TextButton label="Try again" onPress={onRetry} />}</View>;
}

export function InlineError({ error }: { error: unknown }) {
  if (!error) return null;
  return <Text accessibilityLiveRegion="polite" className="mt-2 text-start font-semibold text-[14px] text-wine">{error instanceof Error ? error.message : String(error)}</Text>;
}
