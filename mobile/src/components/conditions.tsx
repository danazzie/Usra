import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { PersonRecord } from '@/api/types';
import { ActionButton } from '@/components/screen';
import { TextButton } from '@/components/small-button';
import { InlineError } from '@/components/states';
import { TextField } from '@/components/text-field';
import { section } from '@/theme/web';

type Fact = { id: string; name: string; details: string | null };

/** A name and a note, for a condition or a medicine. Correcting one offers to take it out too. */
export function FactForm({ personId, fact, what, notesLabel, addPath, onDone }: {
  personId: string; fact?: Fact; what: string; notesLabel: string; addPath: string; onDone: () => void;
}) {
  const client = useQueryClient();
  const [name, setName] = useState(fact?.name ?? '');
  const [details, setDetails] = useState(fact?.details ?? '');
  const [tried, setTried] = useState(false);
  const [removing, setRemoving] = useState(false);
  const done = async () => { await client.invalidateQueries({ queryKey: ['person', personId] }); onDone(); };
  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), ...(details.trim() ? { details: details.trim() } : {}) };
      return fact ? api(`/people/${personId}/records/${fact.id}`, { method: 'PATCH', body }) : api(`/people/${personId}/${addPath}`, { body });
    },
    onSuccess: done,
  });
  const remove = useMutation({ mutationFn: () => api(`/people/${personId}/records/${fact!.id}`, { method: 'DELETE' }), onSuccess: done });
  return (
    <View className="mt-2 gap-3">
      <TextField label={what} value={name} onChangeText={setName} maxLength={200} style={{ backgroundColor: '#FFFFFF' }} error={tried && !name.trim() ? 'Write a name.' : null} />
      <TextField label={notesLabel} value={details} onChangeText={setDetails} maxLength={1000} multiline style={{ backgroundColor: '#FFFFFF' }} />
      <InlineError error={save.error ?? remove.error} />
      <View className="flex-row gap-2.5">
        <ActionButton quiet label="Cancel" onPress={onDone} />
        <ActionButton label={save.isPending ? 'Saving…' : 'Save'} busy={save.isPending} onPress={() => { setTried(true); if (name.trim()) save.mutate(); }} />
      </View>
      {fact && (removing
        ? (
          <View className="flex-row items-center gap-5">
            <Text className="font-semibold text-[15px] text-ink">Take it out of the record?</Text>
            <TextButton label={remove.isPending ? 'Removing…' : 'Yes'} onPress={() => remove.mutate()} />
            <TextButton label="No" onPress={() => setRemoving(false)} />
          </View>
        ) : <TextButton label="Take out of the record" onPress={() => setRemoving(true)} />)}
    </View>
  );
}

/** HR4: ongoing conditions, in the family's own words. */
export function ConditionsCard({ record }: { record: PersonRecord }) {
  const [editing, setEditing] = useState<string | null>(null);
  if (record.conditions.length === 0 && !record.canEdit) return null;
  const form = (fact?: Fact) => (
    <FactForm key={fact?.id ?? 'new'} personId={record.person.id} fact={fact} what="Condition" notesLabel="Notes (optional)" addPath="conditions" onDone={() => setEditing(null)} />
  );
  return (
    <View className="bg-soft p-[18px]" style={{ borderRadius: 22 }}>
      <Text accessibilityRole="header" {...section} className="text-start font-semibold text-sm text-ink-2">Ongoing conditions</Text>
      {record.conditions.length === 0 && editing !== 'new' && <Text className="mt-0.5 text-start font-normal text-[15px] text-ink-2">None recorded.</Text>}
      {record.conditions.map((c) => (editing === c.id ? <View key={c.id}>{form(c)}</View> : (
        <View key={c.id} className="mt-1.5 flex-row items-start gap-3">
          <View className="flex-1">
            <Text className="text-start font-bold text-[17px] leading-[23px] text-ink">{c.name}</Text>
            {c.details && <Text className="mt-0.5 text-start font-normal text-[15px] leading-[21px] text-ink">{c.details}</Text>}
            <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{c.source}</Text>
          </View>
          {record.canEdit && <TextButton label="Change" hint={`Change ${c.name}`} onPress={() => setEditing(c.id)} />}
        </View>
      )))}
      {record.canEdit && (editing === 'new' ? form() : <View className="pt-1"><TextButton icon="plus" label="Add a condition" onPress={() => setEditing('new')} /></View>)}
    </View>
  );
}
