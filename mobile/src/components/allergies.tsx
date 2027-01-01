import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PressableFeedback } from 'heroui-native';
import { useState } from 'react';
import { Keyboard, Text, TextInput, View } from 'react-native';

import { api } from '@/api/client';
import type { PersonRecord } from '@/api/types';
import { ActionButton } from '@/components/screen';
import { InlineError } from '@/components/states';
import { colors } from '@/theme/colors';
import { inputAlign } from '@/theme/direction';
import { section } from '@/theme/web';

/** HR2, HR3: first on every record. "None known" and "not recorded yet" never look the same. */
export function AllergiesCard({ record }: { record: PersonRecord }) {
  const { person, allergies, canEdit } = record;
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [tried, setTried] = useState(false);
  const save = useMutation({
    mutationFn: (body: { none: true } | { items: { name: string }[] }) => api(`/people/${person.id}/allergies`, { method: 'PUT', body }),
    onSuccess: () => { setEditing(false); Keyboard.dismiss(); return client.invalidateQueries({ queryKey: ['person', person.id] }); },
  });
  const recorded = allergies.status !== 'not_recorded';
  const tone = recorded ? { box: 'bg-blush', label: 'text-blush-ink', value: 'text-deep' } : { box: 'bg-wait', label: 'text-wait-ink', value: 'text-wait-ink' };
  const shown = allergies.status === 'not_recorded' ? 'Not recorded yet' : allergies.status === 'none_known' ? 'None known' : allergies.items.map((a) => a.name).join(', ');

  const submit = () => {
    const items = text.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean).map((name) => ({ name }));
    setTried(items.length === 0);
    if (items.length) save.mutate({ items });
  };

  return (
    <View className={`p-[18px] ${tone.box}`} style={{ borderRadius: 22 }}>
      <Text accessibilityRole="header" {...section} className={`text-start font-semibold text-sm ${tone.label}`}>Allergies</Text>
      {editing ? (
        <View className="mt-2 gap-2.5">
          <TextInput
            style={inputAlign}
            value={text}
            onChangeText={setText}
            onSubmitEditing={submit}
            placeholder="For example, penicillin, peanuts"
            placeholderTextColor={colors.ink2}
            accessibilityLabel={`Allergies for ${person.name}, separated by commas`}
            returnKeyType="done"
            maxLength={300}
            autoFocus
            className="min-h-12 rounded-full bg-white px-5 font-normal text-base text-ink"
          />
          <InlineError error={tried ? 'Write at least one allergy, or choose None known.' : save.error} />
          <View className="flex-row gap-2.5">
            <ActionButton quiet label="None known" onPress={() => save.mutate({ none: true })} />
            <ActionButton label={save.isPending ? 'Saving…' : 'Save'} onPress={submit} />
          </View>
          <PressableFeedback onPress={() => setEditing(false)} accessibilityRole="button" className="min-h-11 items-center justify-center">
            <Text className={`font-bold text-[15px] ${tone.label}`}>Cancel</Text>
          </PressableFeedback>
        </View>
      ) : (
        <View className="mt-0.5 flex-row items-center gap-3">
          <View accessibilityLiveRegion="polite" className="flex-1">
            <Text className={`text-start font-bold text-xl leading-[26px] ${tone.value}`}>{shown}</Text>
            <Text className={`mt-0.5 text-start font-normal text-sm leading-5 ${tone.label}`}>
              {allergies.source ?? `Ask ${person.relation === 'self' ? 'your doctor' : `${person.name} or a doctor`}, then add it here.`}
            </Text>
          </View>
          {canEdit && (
            <PressableFeedback
              onPress={() => { setText(allergies.items.map((a) => a.name).join(', ')); setEditing(true); }}
              accessibilityRole="button"
              accessibilityLabel={recorded ? 'Change allergies' : 'Add allergies'}
              className="min-h-11 justify-center rounded-full bg-white px-4"
            >
              <Text className="font-bold text-sm text-wine">{recorded ? 'Change' : 'Add'}</Text>
            </PressableFeedback>
          )}
        </View>
      )}
    </View>
  );
}
