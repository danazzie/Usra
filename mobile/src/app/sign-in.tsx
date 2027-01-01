import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { api } from '@/api/client';
import { ActionButton } from '@/components/screen';
import { InlineError } from '@/components/states';
import { TextField } from '@/components/text-field';
import { useSession } from '@/state/session';

/** Sign in or sign up with a 6-digit code sent to your email. */
export default function SignInScreen() {
  const { top, bottom } = useSafeAreaInsets();
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  // Only the fictional demo accounts on the web demo get their code back (USRA_DEMO_CODES on the server).
  const [demoCode, setDemoCode] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: () => api<{ sent: boolean; demoCode?: string }>('/auth/start', { body: { email } }),
    onSuccess: (r) => { setSentTo(email.trim().toLowerCase()); setCode(''); setDemoCode(r.demoCode ?? null); },
  });
  const check = useMutation({
    mutationFn: () => api<{ token: string }>('/auth/finish', { body: { email: sentTo, code } }),
    onSuccess: ({ token }) => signIn(token),
  });

  const [tried, setTried] = useState(false);
  const submitCode = () => { setTried(true); if (code.length === 6 && !check.isPending) check.mutate(); };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1 bg-white">
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: top + 48, paddingBottom: bottom + 24, paddingHorizontal: 20 }}>
        <Text className="mb-2 text-start font-display text-[40px] leading-[46px] text-wine">Usra</Text>
        {!sentTo ? (
          <>
            <Text accessibilityRole="header" className="mb-2 text-start font-display text-[28px] leading-[34px] text-ink">Your family’s health, handled</Text>
            <Text className="mb-8 text-start font-normal text-base leading-[22px] text-ink-2">Sign in or create an account with your email. We’ll send you a code.</Text>
            <TextField
              label="Email"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              textContentType="emailAddress"
              returnKeyType="send"
              onSubmitEditing={() => send.mutate()}
              placeholder="you@example.com"
            />
            <InlineError error={send.error} />
            <View className="mt-6 flex-row"><ActionButton label={send.isPending ? 'Sending…' : 'Send code'} busy={send.isPending} onPress={() => send.mutate()} /></View>
            <Text className="mt-6 text-start font-normal text-[13.5px] leading-5 text-ink-3">Demo family: sara@usra-demo.test or mama@usra-demo.test. Usra’s own team: operator@usra-demo.test. On the web demo the code shows on the next screen; on the Mac it appears in the server’s window.</Text>
          </>
        ) : (
          <>
            <Text accessibilityRole="header" className="mb-2 text-start font-display text-[28px] leading-[34px] text-ink">Enter your code</Text>
            {demoCode ? (
              <View className="mb-8">
                <Text className="text-start font-normal text-base leading-[22px] text-ink-2">{sentTo} is a demo account, so here is its code. It works for 10 minutes.</Text>
                <View className="mt-3 flex-row items-center gap-3 self-start rounded-2xl bg-soft px-4 py-3">
                  <Text accessibilityLabel={`Demo code ${demoCode.split('').join(' ')}`} className="font-semibold text-[26px] tracking-[6px] text-ink">{demoCode}</Text>
                  <ActionButton quiet label="Use it" onPress={() => setCode(demoCode)} />
                </View>
              </View>
            ) : (
              <Text className="mb-8 text-start font-normal text-base leading-[22px] text-ink-2">We sent a 6-digit code to {sentTo}. It works for 10 minutes.</Text>
            )}
            <TextField
              label="Code"
              value={code}
              onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              autoComplete="one-time-code"
              autoFocus
              onSubmitEditing={submitCode}
              error={tried && code.length < 6 ? 'Write all 6 digits.' : null}
              style={{ letterSpacing: 6, fontSize: 22 }}
            />
            <InlineError error={check.error} />
            <View className="mt-6 flex-row gap-2.5">
              <ActionButton quiet label="Change email" onPress={() => setSentTo(null)} />
              <ActionButton label={check.isPending ? 'Checking…' : 'Sign in'} busy={check.isPending} onPress={submitCode} />
            </View>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
