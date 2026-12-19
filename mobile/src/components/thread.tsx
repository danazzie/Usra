import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/icons';
import { colors } from '@/theme/colors';

export function Thread({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return (
    <View className="mt-2.5 gap-2 bg-chat p-3" style={{ borderRadius: 16 }}>
      <View className="flex-row items-center gap-1.5">
        <Icon name={icon} color={colors.chatGreen} size={14} />
        <Text className="font-bold text-[11.5px] text-ink-2">{title}</Text>
      </View>
      {children}
    </View>
  );
}

type BubbleProps = { from: 'usra' | 'them'; text: string; time?: string; icon?: IconName };

export function Bubble({ from, text, time, icon }: BubbleProps) {
  const ours = from === 'usra';
  return (
    <View
      className={`max-w-[88%] px-[11px] py-2 ${ours ? 'self-end bg-chat-out' : 'self-start bg-white'}`}
      style={{ borderRadius: 12, ...(ours ? { borderEndEndRadius: 4 } : { borderEndStartRadius: 4 }) }}
    >
      <View className="flex-row items-center gap-2">
        {icon && <Icon name={icon} color={colors.ink2} size={18} />}
        <Text className="shrink text-start font-normal text-[13.5px] leading-5 text-ink">{text}</Text>
      </View>
      {time && <Text className="mt-[3px] self-end font-normal text-[11px] text-ink-3">{time}</Text>}
    </View>
  );
}
