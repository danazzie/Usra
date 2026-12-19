import { Text, View } from 'react-native';

import { Icon } from '@/components/icons';
import type { Paper } from '@/data/documents';
import { colors } from '@/theme/colors';

/** The words of a document, with the parts Usra used highlighted. */
export function DocumentPaper({ paper }: { paper: Paper }) {
  return (
    <View className="border border-rule bg-white px-4 py-3.5" style={{ borderRadius: 14, boxShadow: '0 6px 18px -12px rgba(36, 18, 26, 0.25)' }}>
      <View className="mb-2 flex-row items-center gap-2">
        <Icon name="doc" color={colors.ink2} size={16} />
        <Text className="flex-1 text-start font-bold text-[13px] text-ink-2">{paper.heading}</Text>
      </View>
      {paper.lines.map(({ text, marked }) => (
        <Text key={text} className="py-0.5 text-start font-normal text-sm leading-[21px] text-ink-2">
          {marked ? <Text className="bg-blush font-semibold text-wine">{text}</Text> : text}
        </Text>
      ))}
    </View>
  );
}
