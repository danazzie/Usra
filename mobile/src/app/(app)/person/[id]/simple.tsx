import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import { Icon } from '@/components/icons';
import { ActionButton, PushedScreen, Title } from '@/components/screen';
import { fullLink, SendLink } from '@/components/secret-link';
import { ErrorState, InlineError, Loading } from '@/components/states';
import { dayLabel, isoDay, usePeople, useToday } from '@/state/people';
import { colors } from '@/theme/colors';

const points = [
  'One question at a time, in large letters, with Yes and No.',
  'Only questions about you. It doesn’t show your record.',
  'Anyone who has the link can answer for you, so keep it on your own phone.',
  'It stops after 90 days, or when you turn it off.',
];

/** PR6: only for yourself. Someone who helps you can't make one, so they can't answer as you. */
export default function SimpleScreen() {
  const client = useQueryClient();
  const today = useToday();
  const { timezone } = usePeople();
  const [link, setLink] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const page = useQuery({ queryKey: ['simple-link'], queryFn: () => api<{ link: { createdAt: string; expiresAt: string } | null }>('/simple-link') });
  const refresh = () => client.invalidateQueries({ queryKey: ['simple-link'] });
  const make = useMutation({ mutationFn: () => api<{ path: string }>('/simple-link', { body: {} }), onSuccess: async (r) => { setLink(fullLink(r.path)); setReplacing(false); await refresh(); } });
  const off = useMutation({ mutationFn: () => api('/simple-link', { method: 'DELETE' }), onSuccess: async () => { setLink(null); await refresh(); } });
  if (page.isPending) return <PushedScreen><Loading /></PushedScreen>;
  if (page.isError) return <ErrorState error={page.error} onRetry={() => page.refetch()} />;
  const on = page.data.link;
  return (
    <PushedScreen>
      <Title note="A page you can keep on your phone’s home screen, for answering Usra without opening the app.">Simple page</Title>
      <View className="px-5 pt-5">
        {points.map((p) => (
          <View key={p} className="flex-row gap-2.5 py-1.5">
            <View className="pt-0.5"><Icon name="check" color={colors.okInk} size={18} strokeWidth={2.4} /></View>
            <Text className="flex-1 text-start font-normal text-base leading-[22px] text-ink">{p}</Text>
          </View>
        ))}
      </View>
      <View className="px-5 pt-6">
        {link ? (
          <View className="items-center gap-3 bg-soft p-5" style={{ borderRadius: 22 }}>
            <Text className="text-center font-bold text-[17px] text-ink">Your link is ready</Text>
            <Text className="text-center font-normal text-[15px] leading-[21px] text-ink-2">Open it on your phone and add it to the home screen. It is shown only once.</Text>
            <SendLink link={link} onDone={() => setLink(null)} />
          </View>
        ) : on ? (
          <View className="gap-3">
            <Text className="text-start font-semibold text-[15px] leading-[21px] text-ok-ink">It’s on, until {dayLabel(isoDay(new Date(on.expiresAt), timezone), today)}.</Text>
            {replacing && <Text className="text-start font-normal text-[15px] leading-[21px] text-ink">A new link turns the old one off.</Text>}
            <View className="flex-row gap-2.5">
              <ActionButton quiet label={off.isPending ? 'Turning off…' : 'Turn it off'} busy={off.isPending} onPress={() => off.mutate()} />
              <ActionButton label={make.isPending ? 'Making it…' : replacing ? 'Make a new link' : 'Get a new link'} busy={make.isPending} onPress={() => (replacing ? make.mutate() : setReplacing(true))} />
            </View>
          </View>
        ) : <View className="flex-row"><ActionButton label={make.isPending ? 'Making it…' : 'Turn it on'} busy={make.isPending} onPress={() => make.mutate()} /></View>}
        <InlineError error={make.error ?? off.error} />
      </View>
    </PushedScreen>
  );
}
