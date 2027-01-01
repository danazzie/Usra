import type { Ref } from 'react';
import { Text, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';

import { colors } from '@/theme/colors';
import { inputAlign } from '@/theme/direction';

type Props = Omit<TextInputProps, 'ref'> & { label: string; ref?: Ref<TextInputInstance>; /** Shown right under the field. */ error?: string | null };

/** A labelled text field in the app's style. */
export function TextField({ label, style, ref, error, ...props }: Props) {
  return (
    <View className="gap-1.5">
      <Text className="text-start font-semibold text-[14px] text-ink-2">{label}</Text>
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        placeholderTextColor={colors.ink3}
        style={[inputAlign, { minHeight: 52, borderWidth: 1.5, borderColor: error ? colors.wine : 'transparent', borderRadius: 14, backgroundColor: '#F7F2EF', paddingHorizontal: 16, fontSize: 17, color: colors.ink, fontFamily: 'InstrumentSans_400Regular' }, style]}
        {...props}
      />
      {error && <Text accessibilityLiveRegion="polite" className="text-start font-semibold text-[14px] text-wine">{error}</Text>}
    </View>
  );
}
