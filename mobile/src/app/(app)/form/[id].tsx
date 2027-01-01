import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { api, API_URL } from '@/api/client';
import type { FilledForm } from '@/api/types';
import { Icon } from '@/components/icons';
import { ActionButton, ForPerson, PushedScreen, Title } from '@/components/screen';
import { TextButton } from '@/components/small-button';
import { ErrorState, InlineError, Loading } from '@/components/states';
import { TextField } from '@/components/text-field';
import { colors } from '@/theme/colors';
import { section } from '@/theme/web';

/** Every answer can be changed. Each shows where it came from, and each gap says why it is empty. */
function Form({ form }: { form: FilledForm }) {
  const router = useRouter();
  const client = useQueryClient();
  const all = form.sections.flatMap((s) => s.fields);
  const [values, setValues] = useState(() => Object.fromEntries(all.map((f) => [f.key, f.value])));
  const [removing, setRemoving] = useState(false);
  const gaps = all.filter((f) => !values[f.key].trim()).length;
  const edited = all.some((f) => values[f.key] !== f.value);
  const done = form.checked && !edited;
  const refresh = () => Promise.all([client.invalidateQueries({ queryKey: ['form', form.id] }), client.invalidateQueries({ queryKey: ['person', form.personId, 'forms'] })]);
  const check = useMutation({ mutationFn: () => api(`/forms/${form.id}`, { method: 'PATCH', body: { answers: values, checked: true } }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: () => api(`/forms/${form.id}`, { method: 'DELETE' }), onSuccess: async () => { router.back(); await client.invalidateQueries({ queryKey: ['person', form.personId, 'forms'] }); } });
  return (
    <PushedScreen footer={done
      ? <ActionButton label="Open it to print" onPress={() => Linking.openURL(`${API_URL}${form.print}`)} />
      : <ActionButton busy={check.isPending} label={check.isPending ? 'Saving…' : 'I’ve read it. Save'} onPress={() => check.mutate()} />}>
      <ForPerson who={form.personId} />
      <Title note={form.from}>{form.title}</Title>
      <View accessibilityLiveRegion="polite" className={`mx-5 mt-4 flex-row gap-2.5 px-4 py-3.5 ${done ? 'bg-ok' : 'bg-wait'}`} style={{ borderRadius: 18 }}>
        {done && <Icon name="check" color={colors.okInk} />}
        <Text className={`flex-1 text-start font-semibold text-[15px] leading-[21px] ${done ? 'text-ok-ink' : 'text-wait-ink'}`}>
          {done ? `You checked this. Usra hasn’t sent it to anyone.${gaps ? ` ${gaps} empty line${gaps === 1 ? '' : 's'} to fill by hand.` : ''}` : `Read every answer before you use it. ${gaps === 0 ? 'Nothing is empty.' : `${gaps} line${gaps === 1 ? ' is' : 's are'} empty.`}`}
        </Text>
      </View>
      {form.sections.map((s) => (
        <View key={s.title} className="gap-5 px-5 pt-7">
          <Text accessibilityRole="header" {...section} className="-mb-1 text-start font-bold text-[17px] text-ink">{s.title}</Text>
          {s.fields.map((f) => {
            const empty = !values[f.key].trim(), own = values[f.key] !== f.value;
            return (
              <View key={f.key} className="gap-1.5">
                <TextField label={f.label} value={values[f.key]} onChangeText={(v) => setValues({ ...values, [f.key]: v })} multiline={f.long || f.value.includes('\n')} numberOfLines={f.long ? Math.max(2, f.value.split('\n').length) : undefined} maxLength={2000}
                  style={{ ...(f.long ? { minHeight: 76, paddingVertical: 14, textAlignVertical: 'top' as const } : {}), ...(empty ? { borderColor: colors.ring, backgroundColor: colors.white } : {}) }} />
                <Text className="text-start font-normal text-[13.5px] leading-[19px] text-ink-2">{empty ? f.hint : own ? 'Written by you' : f.source ? `From: ${f.source.text}` : ''}</Text>
                {!empty && !own && f.source?.documentId && <View className="-mt-2"><TextButton label="See the document" hint={`See the document for ${f.label}`} onPress={() => router.push(`/document/${f.source!.documentId}`)} /></View>}
              </View>
            );
          })}
        </View>
      ))}
      <View className="px-5 pt-6">
        <InlineError error={check.error ?? remove.error} />
        {removing ? (
          <View className="gap-1">
            <Text className="text-start font-normal text-sm leading-5 text-ink">This deletes the filled form. The record stays as it is.</Text>
            <View className="flex-row gap-5"><TextButton label="Keep it" onPress={() => setRemoving(false)} /><TextButton label={remove.isPending ? 'Deleting…' : 'Delete the form'} onPress={() => remove.mutate()} /></View>
          </View>
        ) : <TextButton label="Delete this form" onPress={() => setRemoving(true)} />}
      </View>
    </PushedScreen>
  );
}

export default function FormScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const form = useQuery({ queryKey: ['form', id], queryFn: () => api<FilledForm>(`/forms/${id}`) });
  if (form.isPending) return <PushedScreen><Loading /></PushedScreen>;
  if (form.isError) return <ErrorState error={form.error} onRetry={() => form.refetch()} />;
  return <Form key={form.data.id} form={form.data} />;
}
