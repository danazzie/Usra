import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/icons';
import { colors } from '@/theme/colors';

export type StepState = 'done' | 'now' | 'later';

const dots = {
  done: { box: 'bg-ok', icon: colors.okInk, spoken: 'Done' },
  now: { box: 'bg-wine', icon: colors.white, spoken: 'Happening now' },
  later: { box: 'bg-soft', icon: colors.ink3, spoken: 'Later' },
} as const;

type StepProps = { state: StepState; icon?: IconName; title: string; note?: string; children?: ReactNode; last?: boolean };

/** One line of what Usra has done, is doing, or will do. */
export function Step({ state, icon, title, note, children, last }: StepProps) {
  const dot = dots[state];
  return (
    <View className="flex-row gap-3 px-5">
      <View className="items-center">
        <View className={`size-[30px] items-center justify-center rounded-full ${dot.box}`}>
          <Icon name={icon ?? (state === 'done' ? 'check' : 'clock')} color={dot.icon} size={15} strokeWidth={2.4} />
        </View>
        {!last && <View className="my-0.5 w-0.5 flex-1 bg-rule" />}
      </View>
      <View className="flex-1 pb-[18px]">
        <Text
          accessibilityLabel={`${dot.spoken}: ${title}`}
          className={`pt-1 text-start font-bold text-[15px] leading-5 ${state === 'later' ? 'text-ink-3' : 'text-ink'}`}
        >
          {title}
        </Text>
        {note && <Text className="mt-[3px] text-start font-normal text-[13.5px] leading-5 text-ink-2">{note}</Text>}
        {children}
      </View>
    </View>
  );
}
