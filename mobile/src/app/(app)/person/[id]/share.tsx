import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { SharesPage, SummaryPage } from '@/api/types';
import { CheckRow } from '@/components/check-row';
import { QrCode } from '@/components/qr';
import { ActionButton, PushedScreen, Title } from '@/components/screen';
import { fullLink, SendLink } from '@/components/secret-link';
import { Pill, TextButton } from '@/components/small-button';
import { ErrorNote, ErrorState, InlineError, Loading } from '@/components/states';
import { TextField } from '@/components/text-field';
import { clock, dayLabel, isoDay, usePeople, useToday } from '@/state/people';
import { section } from '@/theme/web';

const lengths = [[1, '1 day'], [7, '1 week'], [30, '30 days']] as const;
function useWhen() {
  const today = useToday();
  const { timezone } = usePeople();
  return (at: string) => {
    const d = new Date(at);
    const day = dayLabel(isoDay(d, timezone), today);
    return `${day === 'Today' || day === 'Tomorrow' ? day.toLowerCase() : day}, ${clock(new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit' }).format(d))}`;
  };
}

function Made({ link, until, onDone }: { link: string; until: string; onDone: () => void }) {
  return (
    <View className="items-center gap-4 px-5 pt-6">
      <View className="border border-rule bg-white p-2" style={{ borderRadius: 18 }}><QrCode value={link} /></View>
      <Text className="text-center font-normal text-[15px] leading-[22px] text-ink">The doctor scans this with their phone’s camera. No app and no sign-in. It works until {until}.</Text>
      <SendLink link={link} onDone={onDone} />
      <Text className="text-center font-normal text-sm leading-5 text-ink-2">Anyone with this link can open what you shared, so show or send it only to the doctor. You won’t see the code again after you leave this page.</Text>
    </View>
  );
}

/** PR8: exactly what the doctor will read, before it is shared. */
function Preview({ personId }: { personId: string }) {
  const page = useQuery({ queryKey: ['person', personId, 'summary'], queryFn: () => api<SummaryPage>(`/people/${personId}/summary`) });
  if (page.isPending) return <Loading />;
  if (page.isError) return <ErrorNote error="Usra couldn’t load the summary." onRetry={() => page.refetch()} />;
  return (
    <View className="my-3 gap-4 bg-soft p-4" style={{ borderRadius: 18 }}>
      {page.data.sections.map((s) => (
        <View key={s.title}>
          <Text className="text-start font-bold text-[15px] text-ink">{s.title}</Text>
          {s.items.length === 0 && <Text className="text-start font-normal text-sm leading-5 text-ink-2">{s.empty}</Text>}
          {s.items.map((i, n) => (
            <Text key={n} className="pt-1 text-start font-normal text-sm leading-5 text-ink">{i.title}{i.note ? <Text className="text-ink-2"> · {i.note}</Text> : null}</Text>
          ))}
        </View>
      ))}
      <Text className="text-start font-normal text-sm leading-5 text-ink-2">The doctor also sees the name and date of birth. The insurance card is never on it. It’s put together when they open it, so later changes show too.</Text>
    </View>
  );
}

function Active({ personId, share }: { personId: string; share: SharesPage['shares'][number] }) {
  const client = useQueryClient();
  const when = useWhen();
  const [asking, setAsking] = useState(false);
  const cancel = useMutation({
    mutationFn: () => api(`/people/${personId}/shares/${share.id}`, { method: 'DELETE' }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['person', personId] }),
  });
  return (
    <View className="border-b border-rule py-3">
      <Text className="text-start font-bold text-base leading-[21px] text-ink">{share.recipient ?? 'A doctor'}</Text>
      <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{[share.summary ? 'Health summary' : null, ...share.documents].filter(Boolean).join(', ')}</Text>
      <Text className="text-start font-normal text-sm leading-5 text-ink-2">
        {share.lastOpened ? `Opened ${when(share.lastOpened)}` : 'Not opened yet'} · works until {when(share.expiresAt)}
      </Text>
      {asking ? (
        <View accessibilityLiveRegion="polite" className="gap-2.5 pt-2">
          <Text className="text-start font-semibold text-[15px] leading-[21px] text-ink">Cancel this link? It stops working at once, and you’d need to send a new one.</Text>
          <View className="flex-row gap-2.5">
            <ActionButton quiet label="Keep it" onPress={() => setAsking(false)} />
            <ActionButton busy={cancel.isPending} label={cancel.isPending ? 'Cancelling…' : 'Yes, cancel it'} onPress={() => cancel.mutate()} />
          </View>
        </View>
      ) : <TextButton label="Cancel this link" onPress={() => setAsking(true)} />}
      <InlineError error={cancel.error} />
    </View>
  );
}

/** PR7: a doctor sees the chosen documents, for a while, by QR code or link. */
export default function ShareScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const client = useQueryClient();
  const when = useWhen();
  const today = useToday();
  const page = useQuery({ queryKey: ['person', id, 'shares'], queryFn: () => api<SharesPage>(`/people/${id}/shares`) });
  const [chosen, setChosen] = useState<string[]>([]);
  const [summary, setSummary] = useState(true);
  const [reading, setReading] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [days, setDays] = useState<1 | 7 | 30>(1);
  const create = useMutation({
    mutationFn: () => api<{ path: string; expiresAt: string }>(`/people/${id}/shares`, { body: { documentIds: chosen, summary, days, ...(recipient.trim() ? { recipient: recipient.trim() } : {}) } }),
    onSuccess: () => { setChosen([]); setRecipient(''); return client.invalidateQueries({ queryKey: ['person', id] }); },
  });
  if (page.isPending) return <PushedScreen><Loading /></PushedScreen>;
  if (page.isError) return <ErrorState error={page.error} onRetry={() => page.refetch()} />;
  const { person, documents, shares } = page.data;
  if (create.data) {
    return (
      <PushedScreen onClose={() => create.reset()}>
        <Title>Show this to the doctor</Title>
        <Made link={fullLink(create.data.path)} until={when(create.data.expiresAt)} onDone={() => create.reset()} />
      </PushedScreen>
    );
  }
  const count = chosen.length === 0 ? null : chosen.length === 1 ? '1 document' : `${chosen.length} documents`;
  const nothing = !summary && !count;
  return (
    <PushedScreen footer={(
      <ActionButton
        label={create.isPending ? 'Making it…' : nothing ? 'Pick something to share' : `Share ${[summary ? 'the summary' : null, count].filter(Boolean).join(' and ')}`}
        quiet={nothing}
        onPress={() => !nothing && !create.isPending && create.mutate()}
      />
    )}>
      <Title note={`The doctor sees only what you pick, nothing else in ${person.name}’s record.`}>Share with a doctor</Title>
      {shares.length > 0 && (
        <View className="px-5 pt-6">
          <Text accessibilityRole="header" {...section} className="text-start font-bold text-[17px] text-ink">Links that work now</Text>
          {shares.map((s) => <Active key={s.id} personId={id} share={s} />)}
        </View>
      )}
      <View className="px-5 pt-7">
        <Text accessibilityRole="header" {...section} className="mb-1 text-start font-bold text-[17px] text-ink">One-page summary</Text>
        <CheckRow on={summary} title="Health summary" note="Allergies, conditions, medicines, visits, results and vaccinations, as they were written" onPress={() => setSummary(!summary)} />
        <TextButton label={reading ? 'Close the summary' : 'Read it first'} icon={reading ? 'up' : 'down'} onPress={() => setReading(!reading)} />
        {reading && <Preview personId={id} />}
      </View>
      <View className="px-5 pt-7">
        <Text accessibilityRole="header" {...section} className="mb-1 text-start font-bold text-[17px] text-ink">Documents</Text>
        {documents.length === 0 && <Text className="text-start font-normal text-[15px] leading-[22px] text-ink-2">No filed documents yet. Add one in the Inbox first.</Text>}
        {documents.map((d) => {
          const on = chosen.includes(d.id);
          return <CheckRow key={d.id} on={on} title={d.title} note={`${dayLabel(d.date, today)} ${d.date.slice(0, 4)}`} onPress={() => setChosen(on ? chosen.filter((x) => x !== d.id) : [...chosen, d.id])} />;
        })}
      </View>
        <View className="gap-4 px-5 pt-6">
          <View className="gap-2">
            <Text className="text-start font-semibold text-[14px] text-ink-2">How long should it work?</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="How long should it work?" className="flex-row gap-2">
              {lengths.map(([n, label]) => <Pill key={n} label={label} selected={days === n} onPress={() => setDays(n)} />)}
            </View>
          </View>
          <TextField label="Who is it for? (optional, for your own list)" value={recipient} onChangeText={setRecipient} maxLength={150} placeholder="Dr. Karim" />
          <InlineError error={create.error} />
        </View>
    </PushedScreen>
  );
}
