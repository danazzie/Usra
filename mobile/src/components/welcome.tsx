import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { api } from '@/api/client';
import { ActionButton } from '@/components/screen';
import { InlineError } from '@/components/states';
import { TextField } from '@/components/text-field';
import { useSession } from '@/state/session';

/** First sign-in: a name, then a plan of your own (Free). */
export function Welcome() {
  const { top } = useSafeAreaInsets();
  const client = useQueryClient();
  const { signOut } = useSession();
  const [name, setName] = useState('');
  const save = useMutation({
    mutationFn: () => api('/me/setup', { body: { name } }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['me'] }),
  });
  const [tried, setTried] = useState(false);
  const submit = () => { setTried(true); if (name.trim() && !save.isPending) save.mutate(); };
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1 bg-white">
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: top + 48, paddingHorizontal: 20 }}>
        <Text accessibilityRole="header" className="mb-2 text-start font-display text-[30px] leading-[36px] text-ink">Welcome to Usra</Text>
        <Text className="mb-8 text-start font-normal text-base leading-[22px] text-ink-2">What should we call you? You can add your family later.</Text>
        <TextField label="Your name" value={name} onChangeText={setName} autoFocus autoComplete="name" returnKeyType="done" onSubmitEditing={submit} error={tried && !name.trim() ? 'Write your name.' : null} />
        <InlineError error={save.error} />
        <View className="mt-6 flex-row gap-2.5">
          <ActionButton quiet label="Sign out" onPress={signOut} />
          <ActionButton label={save.isPending ? 'Saving…' : 'Continue'} busy={save.isPending} onPress={submit} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
