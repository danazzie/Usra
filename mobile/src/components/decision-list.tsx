import type { Href } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { Text, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import type { Decision } from '@/data/decisions';
import { usePeople } from '@/state/people';

/** What needs the user's OK. Opens the full request; nothing is ever approved from here. */
export function DecisionList({ decisions, onReview, showChannel }: {
  decisions: Decision[];
  onReview: (href: Href) => void;
  /** Adds how Usra is handling each one, for example WhatsApp. */
  showChannel?: boolean;
}) {
  const { name } = usePeople();
  return (
    <View className="mx-5 mt-5 bg-blush px-4" style={{ borderRadius: 22 }}>
      {decisions.map(({ who, topic, channel, question, href }, index) => (
        <PressableFeedback
          key={String(href)}
          onPress={() => onReview(href)}
          accessibilityRole="button"
          accessibilityLabel={`${name(who)}, ${topic}. ${question} Review`}
          className="py-4"
          style={index > 0 && { borderTopWidth: 1, borderTopColor: 'rgba(123, 20, 52, 0.15)' }}
        >
          <View className="flex-row items-center gap-2">
            <Avatar who={who} size={28} />
            <Text className="shrink text-start font-semibold text-sm text-blush-ink">{name(who)} · {topic}</Text>
          </View>
          <View className="mt-2 flex-row items-center gap-3">
            <View className="flex-1">
              <Text className="text-start font-bold text-[17px] leading-[23px] text-deep">{question}</Text>
              {showChannel && <Text className="mt-0.5 text-start font-normal text-sm text-blush-ink">{channel}</Text>}
            </View>
            <View className="h-9 items-center justify-center rounded-full bg-wine px-4">
              <Text className="font-bold text-sm text-white">Review</Text>
            </View>
          </View>
        </PressableFeedback>
      ))}
    </View>
  );
}
