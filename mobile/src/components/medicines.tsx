import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { PersonRecord } from '@/api/types';
import { FactForm } from '@/components/conditions';
import { DateField } from '@/components/date-field';
import { useOrder } from '@/components/order';
import { RepeatOrder } from '@/components/repeat-order';
import { ActionButton } from '@/components/screen';
import { TextButton } from '@/components/small-button';
import { InlineError } from '@/components/states';
import { TextField } from '@/components/text-field';
import { addDays, dayLabel, isoDay, usePeople, useToday } from '@/state/people';
import { section } from '@/theme/web';

type Supply = PersonRecord['supplies'][number];
const white = { backgroundColor: '#FFFFFF' };
const validDate = (s: string) => s === '' || (/^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)));
/** "30" or "1.5"; empty is fine; anything else is null. */
const amount = (s: string) => (s.trim() === '' ? undefined : Number(s.replace(',', '.')) > 0 ? Number(s.replace(',', '.')) : null);

const supplyNote = (s: Supply, today: string) => {
  const soon = (d: string | null, days: number) => d !== null && d <= addDays(today, days);
  if (s.paused) return 'Paused';
  if (s.expiresOn && s.expiresOn < today) return `Expired ${dayLabel(s.expiresOn, today)}`;
  if (soon(s.expiresOn, 30)) return `Expires ${dayLabel(s.expiresOn!, today)}`;
  if (s.runsOutOn && s.runsOutOn < today) return 'May have run out';
  if (s.runsOutOn) return `${soon(s.runsOutOn, 7) ? 'Runs out soon: ' : 'Lasts until '}${dayLabel(s.runsOutOn, today)}`;
  return s.directions ?? 'In use';
};

function useSave(personId: string, send: () => Promise<unknown>, onDone: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: async () => {
      await Promise.all([client.invalidateQueries({ queryKey: ['person', personId] }), client.invalidateQueries({ queryKey: ['reminders'] })]);
      onDone();
    },
  });
}

/** HR4, MS2, MS3: with a count, Usra can say when it runs out or expires. */
function AddMedicine({ personId, onDone }: { personId: string; onDone: () => void }) {
  const [name, setName] = useState('');
  const [directions, setDirections] = useState('');
  const [quantity, setQuantity] = useState('');
  const [perDay, setPerDay] = useState('');
  const [expires, setExpires] = useState('');
  const [tried, setTried] = useState(false);
  const count = amount(quantity), daily = amount(perDay);
  const needsCount = count === undefined && (daily !== undefined || expires !== '');
  const problem = !name.trim() ? 'Write the medicine’s name.' : count === null || daily === null ? 'Write numbers only, like 30.'
    : !validDate(expires) ? 'Write the date like 2027-06-30.' : needsCount ? 'Also say how many you have.' : null;
  const save = useSave(personId, () => api(`/people/${personId}/medicines`, {
    body: {
      name: name.trim(), ...(directions.trim() ? { directions: directions.trim() } : {}),
      ...(count ? { quantity: count } : {}), ...(daily ? { perDay: daily } : {}), ...(expires ? { expiresOn: expires } : {}),
    },
  }), onDone);
  return (
    <View className="mt-2 gap-3 bg-soft p-4" style={{ borderRadius: 18 }}>
      <Text accessibilityRole="header" {...section} className="text-start font-bold text-[17px] text-ink">Add a medicine</Text>
      <TextField label="Name and strength" value={name} onChangeText={setName} maxLength={200} placeholder="As on the box" style={white} />
      <TextField label="Directions on the label (optional)" value={directions} onChangeText={setDirections} maxLength={1000} style={white} />
      <Text className="pt-1 text-start font-normal text-sm leading-5 text-ink-2">To be told before it runs out or expires:</Text>
      <View className="flex-row gap-2.5">
        <View className="flex-1"><TextField label="How many now" value={quantity} onChangeText={setQuantity} keyboardType="decimal-pad" maxLength={6} placeholder="30" style={white} /></View>
        <View className="flex-1"><TextField label="Used a day" value={perDay} onChangeText={setPerDay} keyboardType="decimal-pad" maxLength={5} placeholder="1" style={white} /></View>
      </View>
      <DateField optional white label="Expiry date (optional)" value={expires} onChange={setExpires} />
      {tried && problem && <InlineError error={problem} />}
      <InlineError error={save.error} />
      <View className="flex-row gap-2.5">
        <ActionButton quiet label="Cancel" onPress={onDone} />
        <ActionButton label={save.isPending ? 'Saving…' : 'Save'} onPress={() => { setTried(true); if (!problem && !save.isPending) save.mutate(); }} />
      </View>
    </View>
  );
}

function ChangeSupply({ personId, supply, onDone }: { personId: string; supply: Supply; onDone: () => void }) {
  const [quantity, setQuantity] = useState('');
  const [expires, setExpires] = useState('');
  const [stopping, setStopping] = useState(false);
  const count = amount(quantity);
  const path = `/people/${personId}/supplies/${supply.id}`;
  const refill = useSave(personId, () => api(path, { method: 'PATCH', body: { refilled: true, ...(count ? { quantity: count } : {}), ...(expires ? { expiresOn: expires } : {}) } }), onDone);
  const stop = useSave(personId, () => api(path, { method: 'PATCH', body: { stop: true } }), onDone);
  const ok = count !== null && validDate(expires);
  return (
    <View className="mb-3 gap-3 bg-soft p-4" style={{ borderRadius: 18 }}>
      <Text className="text-start font-semibold text-[15px] leading-[21px] text-ink">Got a new pack? Usra counts from today.</Text>
      <View className="gap-2.5">
        <View><TextField label="How many" value={quantity} onChangeText={setQuantity} keyboardType="decimal-pad" maxLength={6} placeholder="Same as before" style={white} /></View>
        <DateField optional white label="Expires (optional)" value={expires} onChange={setExpires} />
      </View>
      {!ok && (quantity !== '' || expires.length === 10) && <InlineError error="Write the number only, like 30." />}
      <InlineError error={refill.error ?? stop.error} />
      <View className="flex-row gap-2.5">
        <ActionButton quiet label="Cancel" onPress={onDone} />
        <ActionButton label={refill.isPending ? 'Saving…' : 'New pack'} busy={refill.isPending} onPress={() => { if (ok) refill.mutate(); }} />
      </View>
      {stopping ? (
        <View className="gap-1">
          <Text className="text-start font-normal text-sm leading-5 text-ink">This only stops Usra keeping count. Don’t stop taking a medicine without asking the doctor.</Text>
          <View className="flex-row gap-5">
            <TextButton label={stop.isPending ? 'Saving…' : 'Stop keeping count'} onPress={() => stop.mutate()} />
            <TextButton label="Keep it" onPress={() => setStopping(false)} />
          </View>
        </View>
      ) : <TextButton label="Stop keeping count of it" onPress={() => setStopping(true)} />}
    </View>
  );
}

export function Medicines({ record }: { record: PersonRecord }) {
  const today = useToday();
  const [open, setOpen] = useState<string | null>(null);
  const id = record.person.id;
  const close = () => setOpen(null);
  const order = useOrder();
  const { timezone } = usePeople();
  const rows = [
    ...record.supplies.map((s) => ({
      id: s.id, title: s.name, note: supplyNote(s, today), detail: s.directions, action: 'Update', supply: s as Supply | null,
      form: <ChangeSupply personId={id} supply={s} onDone={close} />,
    })),
    ...record.medicines.map((m) => ({
      id: m.id, title: m.name, note: m.source, detail: m.details, action: 'Change', supply: null as Supply | null,
      form: <View className="mb-3 bg-soft p-4" style={{ borderRadius: 18 }}><FactForm personId={id} fact={m} what="Name and strength" notesLabel="Directions on the label (optional)" addPath="medicines" onDone={close} /></View>,
    })),
  ];
  return (
    <>
      {rows.length === 0 && open !== 'new' && <Text className="py-2 text-start font-normal text-[15px] text-ink-2">None recorded.</Text>}
      {rows.map((r) => (
        <View key={r.id} className="border-b border-rule">
          <View className="min-h-[60px] flex-row items-center gap-3 py-3">
            <View className="flex-1">
              <Text className="text-start font-bold text-base leading-[21px] text-ink">{r.title}</Text>
              <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{r.note}</Text>
              {r.detail && r.detail !== r.note && <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{r.detail}</Text>}
            </View>
            {record.canEdit && open !== r.id && <TextButton label={r.action} hint={`${r.action} ${r.title}`} onPress={() => setOpen(r.id)} />}
          </View>
          {r.supply?.order.comingAt ? (
            <Text className="pb-3 text-start font-semibold text-sm leading-5 text-ok-ink">Ordered. It comes {((d) => (d === 'Today' || d === 'Tomorrow' ? d.toLowerCase() : d))(dayLabel(isoDay(new Date(r.supply.order.comingAt), timezone), today))}.</Text>
          ) : r.supply?.canOrder && open !== r.id && (
            <View className="-mt-2 pb-1"><TextButton label={order.isPending && order.variables.supplyId === r.id ? 'Opening…' : r.supply.order.taskId ? 'See the order' : 'Order more'} hint={`${r.supply.order.taskId ? 'See the order for' : 'Order more'} ${r.title}`} onPress={() => !order.isPending && order.mutate({ personId: id, supplyId: r.id })} /></View>
          )}
          {order.isError && order.variables.supplyId === r.id && <View className="pb-3"><InlineError error={order.error} /></View>}
          {r.supply && open !== r.id && <RepeatOrder personId={id} supply={r.supply} />}
          {open === r.id && r.form}
        </View>
      ))}
      {record.canEdit && (open === 'new' ? <AddMedicine personId={id} onDone={close} /> : <View className="pt-1"><TextButton icon="plus" label="Add a medicine" onPress={() => setOpen('new')} /></View>)}
    </>
  );
}
