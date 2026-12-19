import { Chip } from 'heroui-native';
import { Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/icons';
import type { Status } from '@/data/demo';
import { colors } from '@/theme/colors';

const tones = {
  ok: { box: 'bg-ok', label: 'text-ok-ink', icon: colors.okInk },
  wait: { box: 'bg-wait', label: 'text-wait-ink', icon: colors.ink },
  need: { box: 'bg-wine', label: 'text-white', icon: colors.white },
  soft: { box: 'bg-soft', label: 'text-ink-2', icon: colors.ink2 },
} as const;

export function Tag({ tone, text, icon }: { tone: keyof typeof tones; text: string; icon?: IconName }) {
  const style = tones[tone];
  return (
    <Chip className={`gap-[5px] rounded-full px-[9px] py-1 ${style.box}`}>
      {icon && <Icon name={icon} color={style.icon} size={13} strokeWidth={2.4} />}
      <Chip.Label className={`font-bold text-xs ${style.label}`}>{text}</Chip.Label>
    </Chip>
  );
}

export function StatusLine({ status }: { status: Status }) {
  switch (status.kind) {
    case 'done':
      return <Tag tone="ok" icon="check" text={status.text} />;
    case 'needsOk':
      return <Tag tone="need" text="Needs your OK" />;
    case 'live':
      return (
        <View className="flex-row items-center gap-[7px]">
          <View className="size-[7px] rounded-full" style={{ backgroundColor: colors.live }} />
          <Text className="font-semibold text-[13.5px] text-ink">{status.text}</Text>
        </View>
      );
    case 'waiting':
      return (
        <View className="flex-row items-center gap-1">
          <Icon name="clock" color={colors.ink3} size={14} strokeWidth={2} />
          <Text className="font-semibold text-[13.5px] text-ink-2">{status.text}</Text>
        </View>
      );
    case 'call':
      return (
        <View className="flex-row items-center gap-1">
          <Icon name="phone" color={colors.ink3} size={14} />
          <Text className="font-normal text-[13.5px] text-ink-2">{status.text}</Text>
        </View>
      );
    case 'text':
      return <Text className="font-normal text-[13.5px] text-ink-2">{status.text}</Text>;
  }
}
