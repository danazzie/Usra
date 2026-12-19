import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { Icon } from '@/components/icons';
import { colors } from '@/theme/colors';

const HOLD_MS = 900;
/** Lets the user see "Approved" before the screen changes. */
const CONFIRM_MS = 450;

/** Completes only after being held for HOLD_MS, so an approval cannot happen by accident. */
export function HoldButton({ label, onComplete }: { label: string; onComplete: () => void }) {
  const [approved, setApproved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const progress = useSharedValue(0);
  const fill = useAnimatedStyle(() => ({ width: `${progress.get() * 100}%` }));

  useEffect(() => () => clearTimeout(timer.current), []);

  const approve = () => {
    if (approved) return;
    clearTimeout(timer.current);
    setApproved(true);
    progress.set(1);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    timer.current = setTimeout(onComplete, CONFIRM_MS);
  };
  const start = () => {
    if (approved) return;
    progress.set(withTiming(1, { duration: HOLD_MS, easing: Easing.linear }));
    timer.current = setTimeout(approve, HOLD_MS);
  };
  const cancel = () => {
    if (approved) return;
    clearTimeout(timer.current);
    progress.set(withTiming(0, { duration: 250 }));
  };

  return (
    <>
      <Pressable
        onPressIn={start}
        onPressOut={cancel}
        disabled={approved}
        accessibilityRole="button"
        accessibilityLabel={approved ? 'Approved' : label}
        // Holding is awkward with a screen reader, so its deliberate double tap approves instead.
        accessibilityHint="Double tap to approve"
        accessibilityActions={[{ name: 'activate' }]}
        onAccessibilityAction={approve}
        className="mt-3.5 h-[54px] items-center justify-center overflow-hidden rounded-full bg-wine"
      >
        <Animated.View className="absolute bottom-0 start-0 top-0 bg-deep" style={fill} />
        <View className="flex-row items-center gap-2">
          <Icon name={approved ? 'check' : 'lock'} color={colors.white} />
          <Text className="font-bold text-base text-white">{approved ? 'Approved' : label}</Text>
        </View>
      </Pressable>
      <Text className="mt-2 text-center font-normal text-[12.5px] text-blush-ink">
        Press and hold to approve. Let go to cancel.
      </Text>
    </>
  );
}
