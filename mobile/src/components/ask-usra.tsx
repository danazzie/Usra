import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import { useRouter, type Href } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, ScrollView, Text, TextInput, View, type TextInputInstance } from 'react-native';

import { api } from '@/api/client';
import type { ChatMessage, ChatSource, ChatThread } from '@/api/types';
import { Icon } from '@/components/icons';
import { ActionButton } from '@/components/screen';
import { TextButton } from '@/components/small-button';
import { InlineError } from '@/components/states';
import { usePeople } from '@/state/people';
import { colors } from '@/theme/colors';
import { inputAlign } from '@/theme/direction';

/** Examples to tap. `about`: shown only when that person is in the family the signed-in person sees. */
const suggestions: { text: string; about: string }[] = [
  { text: 'What did Mama’s lab report say?', about: 'Mama' },
  { text: 'When are Layla’s next vaccines?', about: 'Layla' },
  { text: 'What does Omar’s school need for his asthma?', about: 'Omar' },
  { text: 'Does our insurance cover dental cleaning?', about: 'Sara' },
  { text: 'What is my contact lens prescription?', about: 'Sara' },
  { text: 'Can Mama take ibuprofen with her tablets?', about: 'Mama' },
  { text: 'When is Omar’s next appointment?', about: 'Omar' },
  { text: 'Mama has chest pain', about: 'Mama' },
];

/** Where a source or an offered screen leads. */
function hrefFor(target: ChatSource | { type: 'week' | 'add' }): { href: Href; label: string } {
  switch (target.type) {
    case 'week': return { href: '/week', label: 'See the week' };
    case 'add': return { href: '/add', label: 'Add a document' };
    case 'event': return { href: `/event/${target.id}`, label: `Open ${target.label}` };
    case 'document': return { href: `/document/${target.id}`, label: `Open ${target.label}` };
    case 'guidance': return { href: { pathname: '/person/[id]/prevention', params: { id: target.personId ?? '' } }, label: 'See vaccines and check-ups' };
    case 'passage': return { href: `/document/${target.documentId}`, label: 'Open the document' };
    case 'fact':
      return target.documentId
        ? { href: `/document/${target.documentId}`, label: 'Open the document' }
        : { href: { pathname: '/person/[id]/records', params: { id: target.personId ?? '' } }, label: 'Open the record' };
    default: return { href: `/person/${target.personId}`, label: `Open ${target.label}` };
  }
}

function Answer({ message }: { message: ChatMessage }) {
  const router = useRouter();
  const { name } = usePeople();
  const [allSources, setAllSources] = useState(false);
  if (message.kind === 'emergency') {
    return (
      <View accessibilityRole="alert" className="gap-3 bg-[#B42318] p-4" style={{ borderRadius: 18 }}>
        <Text className="text-start font-bold text-[17px] leading-[23px] text-white">{message.text}</Text>
        <PressableFeedback onPress={() => Linking.openURL('tel:999')} accessibilityRole="button" className="min-h-12 flex-row items-center justify-center gap-2 rounded-full bg-white px-5">
          <Icon name="phone" color="#B42318" size={20} />
          <Text className="font-bold text-base text-[#B42318]">Call 999</Text>
        </PressableFeedback>
      </View>
    );
  }
  const open = message.open && hrefFor(message.open);
  return (
    <View className="gap-2.5 border border-ring bg-white p-4" style={{ borderRadius: 18 }}>
      {message.kind === 'medical' && (
        <Text className="text-start font-semibold text-sm text-wait-ink">A question for {message.referTo === 'pharmacist' ? 'a pharmacist' : 'a doctor'}</Text>
      )}
      <Text selectable className="text-start font-normal text-[15.5px] leading-[23px] text-ink">{message.text}</Text>
      {/* US2: every answer shows where it came from. */}
      {message.sources.length > 0 && (
        <View className="gap-1 border-t border-rule pt-2.5">
          <Text className="text-start font-semibold text-[12.5px] text-ink-3">From your record</Text>
          {(allSources ? message.sources : message.sources.slice(0, 3)).map((s) => {
            const { href } = hrefFor(s);
            return (
              <PressableFeedback key={`${s.type}-${s.id}`} onPress={() => router.push(href)} accessibilityRole="link" className="min-h-11 flex-row items-center gap-2.5 py-1">
                <Icon name="doc" color={colors.wine} size={17} />
                <View className="flex-1">
                  <Text className="text-start font-semibold text-sm text-ink">{s.personId ? `${name(s.personId)} · ` : ''}{s.label}</Text>
                  {s.quote && s.quote !== s.label && <Text numberOfLines={2} className="text-start font-normal text-[13px] italic leading-[18px] text-ink-2">“{s.quote}”</Text>}
                </View>
                <Icon name="chevron" color={colors.ink3} size={16} />
              </PressableFeedback>
            );
          })}
          {message.sources.length > 3 && (
            <PressableFeedback onPress={() => setAllSources(!allSources)} accessibilityRole="button" className="min-h-11 justify-center self-start">
              <Text className="font-bold text-sm text-wine">{allSources ? 'Show fewer' : `Show all ${message.sources.length}`}</Text>
            </PressableFeedback>
          )}
        </View>
      )}
      {open && <View className="flex-row pt-1"><ActionButton label={open.label} onPress={() => router.push(open.href)} /></View>}
    </View>
  );
}

/** US1: ask Usra in your own words. Changing `focusKey` opens the keyboard. */
export function AskUsra({ focusKey }: { focusKey?: string }) {
  const router = useRouter();
  const client = useQueryClient();
  const { list } = usePeople();
  const input = useRef<TextInputInstance>(null);
  const [text, setText] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const thread = useQuery({ queryKey: ['chat'], queryFn: () => api<ChatThread>('/chat') });
  const send = useMutation({
    mutationFn: (body: { text: string; fresh?: boolean }) => api<{ message: ChatMessage }>('/chat', { body }),
    onSettled: async () => { await client.invalidateQueries({ queryKey: ['chat'] }); setPending(null); },
  });
  const [fresh, setFresh] = useState(false);
  const [earlier, setEarlier] = useState(false);

  useEffect(() => {
    if (!focusKey) return;
    const timer = setTimeout(() => input.current?.focus(), 150);
    return () => clearTimeout(timer);
  }, [focusKey]);

  const ask = (request: string) => {
    const trimmed = request.trim();
    if (!trimmed || send.isPending) return;
    Keyboard.dismiss();
    setText('');
    setPending(trimmed);
    send.mutate({ text: trimmed, fresh });
    setFresh(false);
  };

  const examples = suggestions.filter((s) => list.some((p) => p.name === s.about)).map(({ text: example }) => (
    <PressableFeedback key={example} onPress={() => ask(example)} isDisabled={send.isPending} accessibilityRole="button" className="min-h-11 justify-center rounded-full border border-ring bg-white px-4">
      <Text className="font-semibold text-sm text-ink">{example}</Text>
    </PressableFeedback>
  ));
  // The latest exchanges, oldest first, as a short conversation.
  const recent = fresh ? [] : (thread.data?.messages ?? []).slice(-8);
  // The newest answer sits right under the question box; older ones are one tap away.
  const lastAsked = recent.findLastIndex((m) => m.role === 'user');
  const messages = earlier ? recent : pending ? [] : recent.slice(Math.max(lastAsked, 0));
  const hidden = recent.length - messages.length;
  return (
    <View className="gap-3 px-5 pt-5">
      {thread.data?.notice && (
        <Text className="bg-soft px-4 py-3 text-start font-normal text-[13.5px] leading-[19px] text-ink-2" style={{ borderRadius: 14 }}>{thread.data.notice}</Text>
      )}
      <View className="flex-row items-center gap-1 rounded-full bg-soft p-1.5">
        <PressableFeedback onPress={() => router.push('/add')} accessibilityRole="button" accessibilityLabel="Add a document" className="size-11 items-center justify-center rounded-full">
          <Icon name="attach" color={colors.ink2} />
        </PressableFeedback>
        <TextInput
          style={inputAlign}
          ref={input}
          value={text}
          onChangeText={setText}
          onSubmitEditing={() => ask(text)}
          placeholder="Ask about your family"
          placeholderTextColor={colors.ink2}
          returnKeyType="send"
          maxLength={2000}
          accessibilityLabel="Ask Usra"
          className="min-h-11 flex-1 font-normal text-base text-ink"
        />
        <PressableFeedback onPress={() => ask(text)} accessibilityRole="button" accessibilityLabel="Send" isDisabled={!text.trim() || send.isPending} className={`size-11 items-center justify-center rounded-full bg-wine ${text.trim() ? '' : 'opacity-40'}`}>
          <Icon name="send" color={colors.white} strokeWidth={2.2} />
        </PressableFeedback>
      </View>

      {/* Always there: on the shared demo the chat is rarely empty. One row once a conversation is showing. */}
      {examples.length > 0 && (messages.length === 0 && !pending
        ? <View className="flex-row flex-wrap gap-2">{examples}</View>
        : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" className="-mx-5" contentContainerStyle={{ gap: 8, paddingHorizontal: 20 }}>
            {examples}
          </ScrollView>
        ))}

      <View accessibilityLiveRegion="polite" className="gap-3">
        {messages.map((m) => (m.role === 'user'
          ? <Text key={m.id} className="self-end bg-soft px-4 py-2.5 text-start font-semibold text-[15px] leading-[21px] text-ink" style={{ borderRadius: 18, maxWidth: '85%' }}>{m.text}</Text>
          : <Answer key={m.id} message={m} />))}
        {pending && (
          <>
            <Text className="self-end bg-soft px-4 py-2.5 text-start font-semibold text-[15px] leading-[21px] text-ink" style={{ borderRadius: 18, maxWidth: '85%' }}>{pending}</Text>
            <View className="flex-row items-center gap-2.5 px-1">
              <ActivityIndicator color={colors.wine} />
              <Text className="font-normal text-[15px] text-ink-2">Usra is looking through your record…</Text>
            </View>
          </>
        )}
        <InlineError error={send.error} />
      </View>

      {!pending && (earlier || hidden > 0) && <TextButton label={earlier ? 'Hide earlier questions' : 'Show earlier questions'} onPress={() => setEarlier(!earlier)} />}
      {messages.length > 0 && !pending && (
        <PressableFeedback onPress={() => setFresh(true)} accessibilityRole="button" className="min-h-11 justify-center self-start">
          <Text className="font-bold text-[15px] text-wine">Start a new question</Text>
        </PressableFeedback>
      )}
      <Text className="text-start font-normal text-[13px] leading-[18px] text-ink-3">
        Usra answers from your family’s record and doesn’t give medical advice. In an emergency, call 999.
      </Text>
    </View>
  );
}
