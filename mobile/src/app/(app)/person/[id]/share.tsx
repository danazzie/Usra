import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useState } from 'react';
import { Platform, Share, Text, View } from 'react-native';

import { api, API_URL } from '@/api/client';
import type { SharesPage } from '@/api/types';
import { Icon } from '@/components/icons';
import { QrCode } from '@/components/qr';
import { ActionButton, PushedScreen, Title } from '@/components/screen';
import { Pill, TextButton } from '@/components/small-button';
import { ErrorState, InlineError, Loading } from '@/components/states';
import { TextField } from '@/components/text-field';
import { clock, dayLabel, isoDay, usePeople, useToday } from '@/state/people';
import { colors } from '@/theme/colors';
import { section } from '@/theme/web';

const lengths = [[1, '1 day'], [7, '1 week'], [30, '30 days']] as const;
/** The server may be on the same site ("/api") or have its own address. */
const fullLink = (path: string) => (Platform.OS === 'web' ? new URL(`${API_URL}${path}`, window.location.origin).href : `${API_URL}${path}`);

function useWhen() {
  const today = useToday();
  const { timezone } = usePeople();
  return (at: string) => {
    const d = new Date(at);
    const day = dayLabel(isoDay(d, timezone), today);
    return `${day === 'Today' || day === 'Tomorrow' ? day.toLowerCase() : day}, ${clock(new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit' }).format(d))}`;
  };
}

/** The link is shown once: Usra keeps only a fingerprint of it. */
function Made({ link, until, onDone }: { link: string; until: string; onDone: () => void }) {
  const [note, setNote] = useState<string | null>(null);
  const send = async () => {
    try {
      if (Platform.OS !== 'web') await Share.share({ message: link });
      else { await navigator.clipboard.writeText(link); setNote('Link copied.'); }
    } catch {
      setNote('That didn’t work. Press and hold the link above to copy it.');
    }
  };
  return (
    <View className="items-center gap-4 px-5 pt-6">
      <View className="border border-rule bg-white p-2" style={{ borderRadius: 18 }}><QrCode value={link} /></View>
      <Text className="text-center font-normal text-[15px] leading-[22px] text-ink">The doctor scans this with their phone’s camera. No app and no sign-in. It works until {until}.</Text>
      <Text selectable style={{ width: '100%', ...(Platform.OS === 'web' ? { overflowWrap: 'anywhere' } as object : {}) }} className="text-center font-normal text-[13px] leading-[18px] text-ink-2">{link}</Text>
      <View className="w-full flex-row gap-2.5">
        <ActionButton quiet label="Done" onPress={onDone} />
        <ActionButton label={Platform.OS === 'web' ? 'Copy the link' : 'Send the link'} onPress={send} />
      </View>
      {note && <Text accessibilityLiveRegion="polite" className="font-semibold text-sm text-ink-2">{note}</Text>}
      <Text className="text-center font-normal text-sm leading-5 text-ink-2">Anyone with this link can open these documents, so show or send it only to the doctor. You won’t see the code again after you leave this page.</Text>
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
      <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{share.documents.join(', ')}</Text>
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
  const [recipient, setRecipient] = useState('');
  const [days, setDays] = useState<1 | 7 | 30>(1);
  const create = useMutation({
    mutationFn: () => api<{ path: string; expiresAt: string }>(`/people/${id}/shares`, { body: { documentIds: chosen, days, ...(recipient.trim() ? { recipient: recipient.trim() } : {}) } }),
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
  return (
    <PushedScreen footer={documents.length > 0 ? (
      <ActionButton
        label={create.isPending ? 'Making it…' : chosen.length === 0 ? 'Pick a document first' : `Share ${chosen.length === 1 ? '1 document' : `${chosen.length} documents`}`}
        quiet={chosen.length === 0}
        onPress={() => chosen.length > 0 && !create.isPending && create.mutate()}
      />
    ) : undefined}>
      <Title note={`The doctor sees only the documents you pick, nothing else in ${person.name}’s record.`}>Share with a doctor</Title>
      {shares.length > 0 && (
        <View className="px-5 pt-6">
          <Text accessibilityRole="header" {...section} className="text-start font-bold text-[17px] text-ink">Links that work now</Text>
          {shares.map((s) => <Active key={s.id} personId={id} share={s} />)}
        </View>
      )}
      <View className="px-5 pt-7">
        <Text accessibilityRole="header" {...section} className="mb-1 text-start font-bold text-[17px] text-ink">Which documents?</Text>
        {documents.length === 0 && <Text className="text-start font-normal text-[15px] leading-[22px] text-ink-2">No filed documents yet. Add one in the Inbox first.</Text>}
        {documents.map((d) => {
          const on = chosen.includes(d.id);
          return (
            <PressableFeedback key={d.id} onPress={() => setChosen(on ? chosen.filter((x) => x !== d.id) : [...chosen, d.id])}
              accessibilityRole="checkbox" aria-checked={on} className="min-h-[56px] flex-row items-center gap-3 border-b border-rule py-3">
              <View className={`size-[26px] items-center justify-center rounded-md ${on ? 'bg-wine' : 'border-2 border-ink-3'}`}>
                {on && <Icon name="check" color={colors.white} size={16} strokeWidth={2.8} />}
              </View>
              <View className="flex-1">
                <Text className="text-start font-semibold text-base leading-[21px] text-ink">{d.title}</Text>
                <Text className="text-start font-normal text-sm leading-5 text-ink-2">{dayLabel(d.date, today)} {d.date.slice(0, 4)}</Text>
              </View>
            </PressableFeedback>
          );
        })}
      </View>
      {documents.length > 0 && (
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
      )}
    </PushedScreen>
  );
}
