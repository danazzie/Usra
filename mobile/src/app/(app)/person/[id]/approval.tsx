import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { PersonRecord } from '@/api/types';
import { ActionButton, ForPerson, PushedScreen, Title } from '@/components/screen';
import { Pill } from '@/components/small-button';
import { ErrorState, InlineError, Loading } from '@/components/states';
import { Step } from '@/components/steps';
import { TextField } from '@/components/text-field';

const examples = ['MRI of the knee', 'Physiotherapy', 'Planned hospital stay'];

/** IC5: ask the insurer before the visit. Usra writes the request; the next screen asks for an OK. */
export default function ApprovalScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const client = useQueryClient();
  const record = useQuery({ queryKey: ['person', id], queryFn: () => api<PersonRecord>(`/people/${id}`) });
  const [treatment, setTreatment] = useState('');
  const [tried, setTried] = useState(false);
  const ask = useMutation({
    mutationFn: () => api<{ id: string }>('/tasks/preapproval', { body: { personId: id, treatment: treatment.trim() } }),
    onSuccess: async ({ id: task }) => { await client.invalidateQueries({ queryKey: ['tasks'] }); router.replace(`/task/${task}`); },
  });
  if (record.isPending) return <PushedScreen><Loading /></PushedScreen>;
  if (record.isError) return <ErrorState error={record.error} onRetry={() => record.refetch()} />;
  const short = treatment.trim().length < 3;
  const insurer = record.data.coverage?.insurer ?? 'the insurer';
  return (
    <PushedScreen footer={<ActionButton busy={ask.isPending} label={ask.isPending ? 'Preparing…' : 'Prepare the request'} onPress={() => { setTried(true); if (!short) ask.mutate(); }} />}>
      <ForPerson who={id} />
      <Title note={`Some treatments need ${insurer}’s approval first. Usra prepares the request and follows it until there is an answer.`}>Ask the insurer first</Title>
      <View className="gap-3 px-5 pt-6">
        <TextField label="What needs approval?" value={treatment} onChangeText={setTreatment} maxLength={120} placeholder="As the doctor wrote it" error={tried && short ? 'Write what the doctor asked for.' : null} />
        <View accessibilityLabel="Examples" className="flex-row flex-wrap gap-2">
          {examples.map((e) => <Pill key={e} role="button" label={e} selected={treatment === e} onPress={() => setTreatment(e)} />)}
        </View>
        <InlineError error={ask.error} />
      </View>
      <View className="pt-7">
        <Step state="later" title="You check the request" note="You see exactly what is shared, and say yes or no." />
        <Step state="later" title="The insurer may ask for a letter" note="You choose which one. Usra asks you again before sending it." />
        <Step state="later" title="The answer comes here" note="Usra shows it as it came. Demo: the insurer is simulated." last />
      </View>
      <Text className="px-5 pt-4 text-start font-normal text-sm leading-5 text-ink-2">Usra doesn’t decide what someone needs. Use the words from the doctor’s letter.</Text>
    </PushedScreen>
  );
}
