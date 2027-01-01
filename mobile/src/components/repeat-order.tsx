import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { PersonRecord } from '@/api/types';
import { ActionButton } from '@/components/screen';
import { TextButton } from '@/components/small-button';
import { InlineError } from '@/components/states';
import { TextField } from '@/components/text-field';
import { dayLabel, useToday } from '@/state/people';

/** AP8: order it again by itself, but never above the price the family set. */
export function RepeatOrder({ personId, supply }: { personId: string; supply: PersonRecord['supplies'][number] }) {
  const router = useRouter();
  const client = useQueryClient();
  const today = useToday();
  const [open, setOpen] = useState<'set' | 'stop' | null>(null);
  const [limit, setLimit] = useState(String(Math.ceil(supply.order.priceToday * 1.1)));
  const price = Number(limit.replace(',', '.'));
  const ok = price > 0 && price <= 5000;
  const path = `/people/${personId}/supplies/${supply.id}/repeat`;
  const refresh = () => Promise.all([client.invalidateQueries({ queryKey: ['person', personId] }), client.invalidateQueries({ queryKey: ['tasks'] })]);
  const set = useMutation({ mutationFn: () => api<{ id: string }>(path, { body: { limit: Math.round(price * 100) / 100 } }), onSuccess: async ({ id }) => { setOpen(null); await refresh(); router.push(`/task/${id}`); } });
  const stop = useMutation({ mutationFn: () => api(path, { method: 'DELETE' }), onSuccess: async () => { setOpen(null); await refresh(); } });
  const { repeat, setUpId } = supply.order;

  if (repeat) {
    return (
      <View className="pb-2">
        <Text className="text-start font-normal text-sm leading-5 text-ink-2">Repeats by itself up to {repeat.limit}. Next order: {dayLabel(repeat.nextOn < today ? today : repeat.nextOn, today)}.</Text>
        {open === 'stop' ? (
          <View className="flex-row gap-5"><TextButton label="Keep it" onPress={() => setOpen(null)} /><TextButton label={stop.isPending ? 'Stopping…' : 'Stop repeating'} onPress={() => stop.mutate()} /></View>
        ) : supply.canRepeat && <TextButton label="Stop repeating" hint={`Stop repeating ${supply.name}`} onPress={() => setOpen('stop')} />}
        <InlineError error={stop.error} />
      </View>
    );
  }
  if (!supply.canRepeat) return null;
  if (setUpId) return <View className="-mt-1 pb-1"><TextButton label="Repeat order waits for your OK" hint={`Open the repeat order for ${supply.name}`} onPress={() => router.push(`/task/${setUpId}`)} /></View>;
  if (open !== 'set') return <View className="-mt-1 pb-1"><TextButton label="Repeat automatically" hint={`Repeat ${supply.name} automatically`} onPress={() => setOpen('set')} /></View>;
  return (
    <View className="mb-3 gap-3 bg-soft p-4" style={{ borderRadius: 18 }}>
      <TextField label="Highest price for a pack, in QAR" value={limit} onChangeText={setLimit} keyboardType="decimal-pad" maxLength={7} style={{ backgroundColor: '#FFFFFF' }} error={ok ? null : 'Write a price, like 40.'} />
      <Text className="text-start font-normal text-sm leading-5 text-ink-2">It costs QAR {supply.order.priceToday} today (demo price). Usra orders a week before it runs out. If the price is higher or the pack is different, Usra asks you first.</Text>
      <InlineError error={set.error} />
      <View className="flex-row gap-2.5"><ActionButton quiet label="Cancel" onPress={() => setOpen(null)} /><ActionButton busy={set.isPending} label={set.isPending ? 'Preparing…' : 'Continue'} onPress={() => { if (ok) set.mutate(); }} /></View>
    </View>
  );
}
