import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import { Icon } from '@/components/icons';
import { TextButton } from '@/components/small-button';
import { useTasks } from '@/data/decisions';
import { colors } from '@/theme/colors';
import { section } from '@/theme/web';

/** AP9: what finished or got stuck since this person last looked. Stuck comes first. One that waits for an answer is at the top of Today already. */
export function TaskNews() {
  const router = useRouter();
  const client = useQueryClient();
  const tasks = useTasks();
  const [all, setAll] = useState(false);
  const seen = useMutation({ mutationFn: (id: string) => api(`/tasks/${id}/seen`, { body: {} }), onSettled: () => client.invalidateQueries({ queryKey: ['tasks'] }) });
  const news = (tasks.data?.news ?? []).filter((n) => n.group !== 'needs_you').sort((a, b) => Number(b.kind === 'stuck') - Number(a.kind === 'stuck'));
  if (news.length === 0) return null;
  return (
    <View className="px-5 pt-8">
      <Text accessibilityRole="header" {...section} className="mb-1 text-start font-bold text-[17px] text-ink">News from Usra</Text>
      {(all ? news : news.slice(0, 3)).map((n) => (
        <View key={n.taskId} className={`flex-row items-center border-b border-rule ${seen.isPending && seen.variables === n.taskId ? 'opacity-50' : ''}`}>
          <PressableFeedback onPress={() => router.push(`/task/${n.taskId}`)} accessibilityRole="button" className="min-h-[60px] flex-1 flex-row items-center gap-3 py-3">
            <View className={`size-9 items-center justify-center rounded-full ${n.kind === 'stuck' ? 'bg-wait' : 'bg-ok'}`}>
              <Icon name={n.kind === 'stuck' ? 'bell' : 'check'} color={n.kind === 'stuck' ? colors.waitInk : colors.okInk} size={18} strokeWidth={2.2} />
            </View>
            <View className="flex-1">
              <Text className="text-start font-bold text-base leading-[21px] text-ink">{n.title}</Text>
              <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{n.kind === 'stuck' ? 'Needs another look' : 'Finished'} · {n.note}</Text>
            </View>
          </PressableFeedback>
          {n.kind === 'finished' && (
            <PressableFeedback onPress={() => !seen.isPending && seen.mutate(n.taskId)} accessibilityRole="button" accessibilityLabel={`Got it: ${n.title}`} className="size-11 items-center justify-center">
              <Icon name="close" color={colors.ink2} size={18} />
            </PressableFeedback>
          )}
        </View>
      ))}
      {news.length > 3 && <TextButton label={all ? 'Show fewer' : `Show ${news.length - 3} more`} onPress={() => setAll(!all)} />}
    </View>
  );
}
