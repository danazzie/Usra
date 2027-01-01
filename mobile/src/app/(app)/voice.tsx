import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useState } from 'react';
import { ActivityIndicator, Platform, Text, View } from 'react-native';

import { api } from '@/api/client';
import type { VoiceInfo } from '@/api/types';
import { Icon } from '@/components/icons';
import { ActionButton, PushedScreen, Title } from '@/components/screen';
import { TextButton } from '@/components/small-button';
import { ErrorState, InlineError, Loading } from '@/components/states';
import { TextField } from '@/components/text-field';
import { canDictateHere, useDictation } from '@/state/dictation';
import { canRecordHere, useRecorder } from '@/state/recorder';
import { colors } from '@/theme/colors';
import { section } from '@/theme/web';

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** IN10: say what happened, or type it. The words can be corrected first, and the findings after. */
function VoiceScreen({ info }: { info: VoiceInfo }) {
  const router = useRouter();
  const client = useQueryClient();
  const [text, setText] = useState('');
  const add = (words: string) => setText((t) => [t.trim(), words].filter(Boolean).join(' ').slice(0, info.maxCharacters));
  const close = () => (router.canGoBack() ? router.back() : router.replace('/inbox'));

  const listen = useMutation({
    mutationFn: async (audio: Blob) => {
      const form = new FormData();
      form.append('file', new File([audio], 'note', { type: audio.type }));
      return api<{ text: string }>('/voice/transcribe', { form });
    },
    onSuccess: (r) => add(r.text),
  });
  // With an OpenAI key the server turns the recording into text; without one, the browser does it if it can.
  const upload = info.canRecord && canRecordHere;
  const canSpeak = upload || canDictateHere;
  const recorder = useRecorder(info.maxSeconds, (audio) => listen.mutate(audio));
  const dictation = useDictation(info.maxSeconds, add);
  const mic = upload ? recorder : dictation;
  const pick = async () => {
    const result = await DocumentPicker.getDocumentAsync({ type: 'audio/*', copyToCacheDirectory: true });
    if (!result.canceled) listen.mutate(await (await fetch(result.assets[0].uri)).blob());
  };
  const send = useMutation({
    mutationFn: () => api<{ id: string; duplicate: boolean; emergency: string | null }>('/voice', { body: { text: text.trim() } }),
    onSuccess: async (r) => {
      await client.invalidateQueries({ queryKey: ['inbox'] });
      router.replace({ pathname: '/document/[id]', params: { id: r.id, ...(r.duplicate ? { again: '1' } : {}), ...(r.emergency ? { urgent: r.emergency } : {}) } });
    },
  });

  const recording = mic.seconds !== null;
  const ready = text.trim().length >= 3 && !recording && !listen.isPending && !send.isPending;
  return (
    <PushedScreen
      onClose={close}
      footer={<ActionButton quiet={!ready} label={send.isPending ? 'Sending…' : 'Give it to Usra'} onPress={() => ready && send.mutate()} />}
    >
      <Title note="A visit, a result, a new medicine, a date. Usra sorts it out and asks you before anything is saved.">Tell Usra</Title>

      {info.notice && (
        <View className="mx-5 mt-4 bg-wait px-4 py-3" style={{ borderRadius: 14 }}>
          <Text className="text-start font-normal text-sm leading-5 text-wait-ink">{info.notice}</Text>
        </View>
      )}

      {canSpeak ? (
        <View className="items-center gap-2.5 px-5 pt-7">
          <PressableFeedback
            onPress={() => (recording ? mic.stop() : void mic.start())}
            isDisabled={listen.isPending}
            accessibilityRole="button"
            accessibilityLabel={recording ? 'Stop recording' : 'Start recording'}
            className={`size-[88px] items-center justify-center rounded-full ${recording ? 'bg-ink' : 'bg-wine'}`}
          >
            {listen.isPending ? <ActivityIndicator color={colors.white} /> : <Icon name={recording ? 'stop' : 'mic'} color={colors.white} size={36} />}
          </PressableFeedback>
          <Text accessibilityLiveRegion={recording ? 'none' : 'polite'} className="font-semibold text-[15px] text-ink">
            {recording ? `${upload ? 'Recording' : 'Listening'} ${mmss(mic.seconds!)} of ${mmss(info.maxSeconds)}. Tap to stop.` : listen.isPending ? 'Turning it into text…' : text ? 'Tap to add more' : 'Tap and speak'}
          </Text>
          {recording && !!dictation.heard && <Text className="text-center font-normal text-base leading-6 text-ink">{dictation.heard}</Text>}
          {upload && !recording && !listen.isPending && <View><TextButton label="Use an audio file" onPress={() => void pick()} /></View>}
          <Text className="text-center font-normal text-[13px] leading-[18px] text-ink-2">
            {upload
              ? 'The recording goes to OpenAI to be turned into text. Usra keeps the words, not the sound.'
              : 'Your browser turns speech into text, and may send the sound to its maker, such as Google or Apple. Usra gets only the words. Speak in English.'}
          </Text>
        </View>
      ) : (
        <Text className="px-5 pt-5 text-start font-normal text-sm leading-5 text-ink-2">
          {Platform.OS === 'web'
            ? 'This browser can’t turn speech into text. Open Usra in Chrome or Safari to speak, or type your note.'
            : 'Type your note, or tap the microphone on your keyboard to speak it.'}
        </Text>
      )}
      <View className="px-5"><InlineError error={mic.problem ?? listen.error} /></View>

      <View className="px-5 pt-6">
        <TextField
          label={text ? 'Is this what you meant? Correct anything that’s wrong.' : canSpeak ? 'Or type it' : 'Your note'}
          value={text}
          onChangeText={setText}
          editable={!recording}
          multiline
          maxLength={info.maxCharacters}
          placeholder="Mama saw the doctor today…"
          style={{ minHeight: 160, paddingTop: 14, lineHeight: 24, textAlignVertical: 'top' }}
        />
        <InlineError error={send.error} />
      </View>

      {!text && !recording && (
        <View className="px-5 pt-7">
          <Text accessibilityRole="header" {...section} className="text-start font-bold text-[17px] text-ink">Try a sample</Text>
          <Text className="mb-1 mt-1 text-start font-normal text-sm leading-5 text-ink-2">Made-up notes for the demo family.</Text>
          {info.samples.map((s) => (
            <PressableFeedback key={s.id} onPress={() => setText(s.text)} accessibilityRole="button" className="min-h-[56px] flex-row items-center gap-3.5 border-b border-rule">
              <Icon name="mic" color={colors.wine} size={20} />
              <Text className="flex-1 text-start font-semibold text-base text-ink">{s.label}</Text>
            </PressableFeedback>
          ))}
        </View>
      )}
    </PushedScreen>
  );
}

export default function VoiceRoute() {
  const info = useQuery({ queryKey: ['voice'], queryFn: () => api<VoiceInfo>('/voice') });
  if (info.isPending) return <PushedScreen><Loading /></PushedScreen>;
  if (info.isError) return <ErrorState error={info.error} onRetry={() => info.refetch()} />;
  return <VoiceScreen info={info.data} />;
}
