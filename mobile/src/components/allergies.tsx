import { PressableFeedback } from 'heroui-native';
import { useState } from 'react';
import { Keyboard, Text, TextInput, View } from 'react-native';

import { ActionButton } from '@/components/screen';
import { people, type PersonId } from '@/data/demo';
import { useDemo } from '@/state/demo-state';
import { colors } from '@/theme/colors';
import { inputAlign } from '@/theme/direction';

/** First on every record. A missing answer is always said out loud, never left out. */
export function AllergiesCard({ who }: { who: PersonId }) {
  const { allergies, setAllergies } = useDemo();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const known = allergies[who];
  const tone = known ? { box: 'bg-blush', label: 'text-blush-ink', value: 'text-deep' } : { box: 'bg-wait', label: 'text-wait-ink', value: 'text-wait-ink' };

  const save = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    Keyboard.dismiss();
    setAllergies(who, { text: trimmed, source: 'You added this today' });
    setEditing(false);
  };
  const startEditing = () => {
    setText(known && known.text !== 'None known' ? known.text : '');
    setEditing(true);
  };

  return (
    <View className={`p-[18px] ${tone.box}`} style={{ borderRadius: 22 }}>
      <Text accessibilityRole="header" className={`text-start font-semibold text-sm ${tone.label}`}>Allergies</Text>
      {editing ? (
        <View className="mt-2 gap-2.5">
          <TextInput
            style={inputAlign}
            value={text}
            onChangeText={setText}
            onSubmitEditing={() => save(text)}
            placeholder="For example, penicillin"
            placeholderTextColor={colors.ink2}
            accessibilityLabel={`Allergies for ${people[who].name}`}
            returnKeyType="done"
            maxLength={120}
            className="min-h-12 rounded-full bg-white px-5 font-normal text-base text-ink"
          />
          <View className="flex-row gap-2.5">
            <ActionButton label="Save" onPress={() => save(text)} />
            <ActionButton quiet label="None known" onPress={() => save('None known')} />
          </View>
          <PressableFeedback onPress={() => setEditing(false)} accessibilityRole="button" className="min-h-11 items-center justify-center">
            <Text className={`font-bold text-[15px] ${tone.label}`}>Cancel</Text>
          </PressableFeedback>
        </View>
      ) : (
        <View className="mt-0.5 flex-row items-center gap-3">
          <View accessibilityLiveRegion="polite" className="flex-1">
            <Text className={`text-start font-bold text-xl leading-[26px] ${tone.value}`}>{known?.text ?? 'Not recorded yet'}</Text>
            <Text className={`mt-0.5 text-start font-normal text-sm leading-5 ${tone.label}`}>
              {known?.source ?? `Ask ${people[who].name} or a doctor, then add it here.`}
            </Text>
          </View>
          <PressableFeedback
            onPress={startEditing}
            accessibilityRole="button"
            accessibilityLabel={known ? 'Change allergies' : 'Add allergies'}
            className="min-h-11 justify-center rounded-full bg-white px-4"
          >
            <Text className="font-bold text-sm text-wine">{known ? 'Change' : 'Add'}</Text>
          </PressableFeedback>
        </View>
      )}
    </View>
  );
}
