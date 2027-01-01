import { useRouter, type Href } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { Text, View } from 'react-native';

import type { RecordGroup } from '@/api/types';
import { Icon } from '@/components/icons';
import { KindBadge } from '@/components/record-kind';
import { colors } from '@/theme/colors';

type RecordRowProps = { title: string; note: string; detail?: string; href?: Href; last?: boolean; kind?: RecordGroup };

/** One line of a record. Only rows that open something show an arrow. */
export function RecordRow({ title, note, detail, href, last, kind }: RecordRowProps) {
  const router = useRouter();
  const className = `min-h-[60px] flex-row items-center gap-3 py-3 ${last ? '' : 'border-b border-rule'}`;
  const body = (
    <>
      {kind && <KindBadge group={kind} />}
      <View className="flex-1">
        <Text className="text-start font-bold text-base leading-[21px] text-ink">{title}</Text>
        <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{note}</Text>
        {detail && <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{detail}</Text>}
      </View>
      {href && <Icon name="chevron" color={colors.ink3} size={18} />}
    </>
  );
  return href ? (
    <PressableFeedback onPress={() => router.push(href)} accessibilityRole="button" className={className}>{body}</PressableFeedback>
  ) : (
    <View className={className}>{body}</View>
  );
}
