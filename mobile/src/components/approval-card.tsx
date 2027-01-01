import { PressableFeedback } from 'heroui-native';
import { Text, View } from 'react-native';

import { HoldButton } from '@/components/hold-button';
import { Icon } from '@/components/icons';
import { colors } from '@/theme/colors';
import { section } from '@/theme/web';

type ApprovalCardProps = {
  title: string;
  /** Why Usra is asking. */
  reason?: string;
  /** Something to know before deciding. */
  warning?: string;
  /** Exactly what will be shared or done. */
  will: string[];
  /** What will not happen. */
  wont: string[];
  holdLabel: string;
  onApprove: () => void;
  /** Ways to not approve. Every request needs at least one. */
  otherAnswers: { label: string; onPress: () => void }[];
};

/** Shows what Usra is asking to do. Nothing happens until the button has been held. */
export function ApprovalCard({ title, reason, warning, will, wont, holdLabel, onApprove, otherAnswers }: ApprovalCardProps) {
  const rows = [...will.map((text) => ({ text, yes: true })), ...wont.map((text) => ({ text, yes: false }))];
  return (
    <View className="mx-5 mt-1 bg-blush p-[18px]" style={{ borderRadius: 22 }}>
      <Text accessibilityRole="header" {...section} className="text-start font-bold text-lg leading-[23px] text-deep">{title}</Text>
      {reason && <Text className="mt-1.5 text-start font-normal text-sm leading-5 text-blush-ink">{reason}</Text>}
      <View className="mt-3">
        {rows.map(({ text, yes }) => (
          <View key={text} accessible accessibilityLabel={yes ? `Yes: ${text}` : `No: ${text}`} className="flex-row gap-2 py-[5px]">
            <View className="w-[22px] pt-px">
              <Icon name={yes ? 'check' : 'close'} color={yes ? colors.okInk : colors.wine} size={17} strokeWidth={2.4} />
            </View>
            <Text className="flex-1 text-start font-normal text-sm leading-5 text-deep">{text}</Text>
          </View>
        ))}
      </View>
      {warning && (
        <View className="mt-2 bg-wait px-3 py-2.5" style={{ borderRadius: 12 }}>
          <Text className="text-start font-semibold text-sm leading-5 text-wait-ink">{warning}</Text>
        </View>
      )}
      <HoldButton label={holdLabel} onComplete={onApprove} />
      <View className="mt-1.5 flex-row justify-center gap-2">
        {otherAnswers.map(({ label, onPress }) => (
          <PressableFeedback key={label} onPress={onPress} accessibilityRole="button" className="min-h-11 flex-1 items-center justify-center rounded-full px-3">
            <Text className="font-bold text-[15px] text-wine">{label}</Text>
          </PressableFeedback>
        ))}
      </View>
    </View>
  );
}
