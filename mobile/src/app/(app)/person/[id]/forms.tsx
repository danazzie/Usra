import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { FormsPage } from '@/api/types';
import { RecordRow } from '@/components/record-row';
import { ForPerson, PushedScreen, Title } from '@/components/screen';
import { TextButton } from '@/components/small-button';
import { ErrorState, InlineError, Loading } from '@/components/states';
import { dayLabel, isoDay, usePeople, useToday } from '@/state/people';
import { section } from '@/theme/web';

const gapsText = (n: number) => (n === 0 ? 'Every line filled' : `${n} line${n === 1 ? '' : 's'} left for you`);

/** Forms Usra can fill from this person's record, and the ones already filled. */
export default function FormsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const client = useQueryClient();
  const today = useToday();
  const { timezone } = usePeople();
  const page = useQuery({ queryKey: ['person', id, 'forms'], queryFn: () => api<FormsPage>(`/people/${id}/forms`) });
  const fill = useMutation({
    mutationFn: (templateId: string) => api<{ id: string }>(`/people/${id}/forms`, { body: { templateId } }),
    onSuccess: async ({ id: form }) => { await client.invalidateQueries({ queryKey: ['person', id, 'forms'] }); router.push(`/form/${form}`); },
  });
  if (page.isPending) return <PushedScreen><Loading /></PushedScreen>;
  if (page.isError) return <ErrorState error={page.error} onRetry={() => page.refetch()} />;
  const { templates, forms } = page.data;
  return (
    <PushedScreen>
      <ForPerson who={id} />
      <Title note="Usra copies what the record says and shows where each answer came from. What it doesn’t know stays empty.">Fill in a form</Title>
      <View className="px-5 pt-5">
        {templates.map((t) => (
          <View key={t.id} className="mb-3 bg-soft px-4 pb-1.5 pt-4" style={{ borderRadius: 18 }}>
            <Text className="text-start font-bold text-base leading-[21px] text-ink">{t.title}</Text>
            <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{t.from}</Text>
            <TextButton label={fill.isPending && fill.variables === t.id ? 'Filling…' : 'Fill it in'} hint={`Fill in the ${t.title.toLowerCase()}`} onPress={() => !fill.isPending && fill.mutate(t.id)} />
          </View>
        ))}
        <InlineError error={fill.error} />
      </View>
      {forms.length > 0 && (
        <View className="px-5 pt-5">
          <Text accessibilityRole="header" {...section} className="mb-1 text-start font-bold text-[17px] text-ink">Filled before</Text>
          {forms.map((f, i) => (
            <RecordRow key={f.id} title={f.title} note={`${f.from} · ${dayLabel(isoDay(new Date(f.at), timezone), today)}`} detail={f.checked ? 'Checked' : gapsText(f.gaps)} href={`/form/${f.id}`} last={i === forms.length - 1} />
          ))}
        </View>
      )}
    </PushedScreen>
  );
}
