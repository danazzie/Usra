import { useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, Text, TextInput, View, type TextInputInstance } from 'react-native';

import { Icon } from '@/components/icons';
import { ActionButton } from '@/components/screen';
import { answerFor, suggestions, type Answer } from '@/data/ask';
import { useDemo } from '@/state/demo-state';
import { colors } from '@/theme/colors';
import { inputAlign } from '@/theme/direction';

/** The box for asking Usra, with its latest reply. Changing `focusKey` opens the keyboard. */
export function AskUsra({ focusKey }: { focusKey?: string }) {
  const router = useRouter();
  const { approvals } = useDemo();
  const input = useRef<TextInputInstance>(null);
  const [text, setText] = useState('');
  const [reply, setReply] = useState<{ request: string; answer: Answer } | null>(null);

  useEffect(() => {
    if (!focusKey) return;
    // Waits for the tab to be on screen, otherwise the keyboard may not open.
    const timer = setTimeout(() => input.current?.focus(), 150);
    return () => clearTimeout(timer);
  }, [focusKey]);

  const ask = (request: string) => {
    const trimmed = request.trim();
    if (!trimmed) return;
    Keyboard.dismiss();
    setText('');
    setReply({ request: trimmed, answer: answerFor(trimmed, approvals) });
  };

  const open = reply?.answer.open;
  return (
    <View className="gap-3 px-5 pt-5">
      <View className="flex-row items-center gap-1 rounded-full bg-soft p-1.5">
        <PressableFeedback
          onPress={() => router.push('/add')}
          accessibilityRole="button"
          accessibilityLabel="Add a document"
          className="size-11 items-center justify-center rounded-full"
        >
          <Icon name="attach" color={colors.ink2} />
        </PressableFeedback>
        <TextInput
          style={inputAlign}
          ref={input}
          value={text}
          onChangeText={setText}
          onSubmitEditing={() => ask(text)}
          placeholder="Book, refill or check"
          placeholderTextColor={colors.ink2}
          returnKeyType="send"
          accessibilityLabel="Ask Usra"
          className="min-h-11 flex-1 font-normal text-base text-ink"
        />
        <PressableFeedback
          onPress={() => ask(text)}
          accessibilityRole="button"
          accessibilityLabel="Send"
          className="size-11 items-center justify-center rounded-full bg-wine"
        >
          <Icon name="send" color={colors.white} strokeWidth={2.2} />
        </PressableFeedback>
      </View>

      <View className="flex-row flex-wrap gap-2">
        {suggestions.map((suggestion) => (
          <PressableFeedback
            key={suggestion}
            onPress={() => ask(suggestion)}
            accessibilityRole="button"
            className="min-h-11 justify-center rounded-full border border-ring bg-white px-4"
          >
            <Text className="font-semibold text-sm text-ink">{suggestion}</Text>
          </PressableFeedback>
        ))}
      </View>

      {reply && (
        <View accessibilityLiveRegion="polite" className="border border-ring bg-white p-4" style={{ borderRadius: 18 }}>
          <View className="flex-row items-start gap-2">
            <Text className="flex-1 text-start font-bold text-base leading-[22px] text-ink">{reply.request}</Text>
            <PressableFeedback
              onPress={() => setReply(null)}
              accessibilityRole="button"
              accessibilityLabel="Close this answer"
              className="-me-2.5 -mt-2.5 size-11 items-center justify-center"
            >
              <Icon name="close" color={colors.ink3} size={18} />
            </PressableFeedback>
          </View>
          <Text className="mt-1 text-start font-normal text-[15px] leading-[22px] text-ink-2">{reply.answer.text}</Text>
          {open && (
            <View className="mt-3.5 flex-row">
              <ActionButton label={open.label} onPress={() => router.push(open.href)} />
            </View>
          )}
        </View>
      )}
    </View>
  );
}
