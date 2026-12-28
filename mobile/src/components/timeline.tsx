import { Image } from 'expo-image';
import type { Href } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { Text, View } from 'react-native';
import Svg, { Line } from 'react-native-svg';

import { careArt } from '@/components/art';
import { Icon } from '@/components/icons';
import { StatusLine } from '@/components/status';
import type { TimelineItem } from '@/data/live';
import { usePeople } from '@/state/people';
import { colors } from '@/theme/colors';

const needsOk = (item: TimelineItem) => !!item.status?.some((s) => s.kind === 'needsOk');

function TimelineRow({ item, isLast, onOpen }: { item: TimelineItem; isLast: boolean; onOpen: (href: Href) => void }) {
  const { look } = usePeople();
  const body = (
    <>
      <Text className="text-start font-semibold text-[12.5px] text-ink-3">{item.meta}</Text>
      <Text
        className={`mt-px text-start font-bold text-base leading-[21px] ${item.done ? 'text-ink-3 line-through' : 'text-ink'}`}
      >
        {item.title}
      </Text>
      {item.status && (
        <View className="mt-1.5 flex-row flex-wrap items-center gap-1.5">
          {item.status.map((status) => <StatusLine key={status.kind} status={status} />)}
        </View>
      )}
    </>
  );

  return (
    <View className="flex-row gap-2">
      <Text className="w-11 pt-[13px] text-start font-semibold text-[12.5px] text-ink-3">{item.time}</Text>

      <View className="w-12 items-center">
        <View
          className="w-11 flex-1 items-center rounded-[22px] pt-[3px]"
          style={{ minHeight: item.pillHeight ?? 44, backgroundColor: look(item.who).fill, opacity: item.done ? 0.5 : 1 }}
        >
          <Image
            source={careArt[item.art]}
            style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: colors.artBackground, boxShadow: '0 0 0 2px rgba(255, 255, 255, 0.7)' }}
          />
        </View>
        {isLast ? (
          <View className="h-5" />
        ) : (
          <Svg width={2} height={20}>
            <Line x1={1} y1={2} x2={1} y2={20} stroke={colors.ring} strokeWidth={2} strokeLinecap="round" strokeDasharray="0.1 5" />
          </Svg>
        )}
      </View>

      {item.href ? (
        <PressableFeedback
          onPress={() => onOpen(item.href as Href)}
          accessibilityRole="button"
          accessibilityLabel={`${item.title}. ${item.meta}${needsOk(item) ? '. Needs your OK' : ''}`}
          className="flex-1 pb-5 pt-[5px]"
        >
          {body}
        </PressableFeedback>
      ) : (
        <View className="flex-1 pb-5 pt-[5px]">{body}</View>
      )}

      <View className="w-[26px] pt-2.5">
        {item.done && (
          <View accessible accessibilityLabel="Done" className="size-[26px] items-center justify-center rounded-full bg-ok-ink">
            <Icon name="check" color={colors.white} size={15} strokeWidth={2.8} />
          </View>
        )}
      </View>
    </View>
  );
}

export function Timeline({ items, onOpen }: { items: TimelineItem[]; onOpen: (href: Href) => void }) {
  return (
    <View className="px-5 pt-[18px]">
      {items.map((item, index) => (
        <TimelineRow key={item.id} item={item} isLast={index === items.length - 1} onOpen={onOpen} />
      ))}
    </View>
  );
}
