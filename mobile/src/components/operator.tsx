import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PressableFeedback } from 'heroui-native';
import { useState, type ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { api } from '@/api/client';
import type { Me, OpsItem, OpsTask } from '@/api/types';
import { Icon } from '@/components/icons';
import { ActionButton, Facts, Title } from '@/components/screen';
import { TextButton } from '@/components/small-button';
import { ErrorNote, InlineError, Loading } from '@/components/states';
import { Tag } from '@/components/status';
import { TextField } from '@/components/text-field';
import { clock } from '@/state/people';
import { useSession } from '@/state/session';
import { colors } from '@/theme/colors';
import { section } from '@/theme/web';

const TZ = 'Asia/Qatar';
const when = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ })}, ${clock(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ }).format(d))}`;
};
const plain = (name: string) => name.replace(' (demo)', '');
const problems: Record<string, string> = { slot_taken: 'The time was taken before the clinic confirmed.', letter_needed: 'The insurer needs the doctor’s letter.', insurer_no: 'The insurer said no.', booking_moved: 'The booking changed first.' };

function Part({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <View className="px-5 pt-7">
      <Text accessibilityRole="header" {...section} className="text-start font-bold text-[17px] text-ink">{title}</Text>
      {note && <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{note}</Text>}
      <View className="pt-2">{children}</View>
    </View>
  );
}

/** OP2: the task and what it shares. More than that needs a reason, lasts 15 minutes, and the family sees it. */
function Open({ id, onBack }: { id: string; onBack: () => void }) {
  const client = useQueryClient();
  const task = useQuery({ queryKey: ['ops', id], queryFn: () => api<OpsTask>(`/ops/${id}`), refetchInterval: 30_000 });
  const [slot, setSlot] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState(false);
  const finish = async () => { onBack(); await client.invalidateQueries({ queryKey: ['ops'] }); };
  const suggest = useMutation({ mutationFn: () => api(`/ops/${id}/suggest`, { body: { slotId: slot } }), onSuccess: finish });
  const reply = useMutation({ mutationFn: () => api(`/ops/${id}/reply`, { body: { text } }), onSuccess: finish });
  const open = useMutation({ mutationFn: () => api(`/ops/${id}/details`, { body: { reason } }), onSuccess: async () => { setAsking(false); setReason(''); await task.refetch(); } });
  if (task.isPending) return <Loading />;
  if (task.isError) return <View className="px-5 pt-4"><ErrorNote error={task.error} onRetry={() => task.refetch()} /><TextButton label="Back to the list" onPress={finish} /></View>;
  const t = task.data;
  return (
    <>
      <View className="px-3"><PressableFeedback onPress={onBack} accessibilityRole="button" className="min-h-11 flex-row items-center gap-0.5 self-start px-2"><Icon name="back" color={colors.wine} /><Text className="font-semibold text-base text-wine">All requests</Text></PressableFeedback></View>
      <Title note={`For ${t.personName}. Asked ${when(t.askedAt)}.`}>{t.title}</Title>
      {t.note && <View className="mx-5 mt-4 bg-soft px-4 py-3.5" style={{ borderRadius: 18 }}><Text className="text-start font-semibold text-[13.5px] text-ink-2">The family wrote</Text><Text className="text-start font-normal text-base leading-[22px] text-ink">{t.note}</Text></View>}
      {t.problem && <View className="mx-5 mt-3 bg-wait px-4 py-3.5" style={{ borderRadius: 18 }}><Text className="text-start font-semibold text-[15px] leading-[21px] text-wait-ink">{problems[t.problem] ?? 'This task is stuck.'}</Text></View>}

      <Part title="What you can see" note="Only what this task shares. Health records and documents stay with the family.">
        {t.discloses.map((d) => <Text key={d} className="py-1 text-start font-normal text-[15px] leading-[21px] text-ink">{d}</Text>)}
        {t.private ? (
          <View className="mt-2 bg-soft px-4 py-2" style={{ borderRadius: 18 }}>
            <Facts rows={[['Born', t.private.dateOfBirth ?? 'Not in the task'], ['Insurer', t.private.insurer ?? 'Not in the task'], ['Number', t.private.memberNumber ?? 'Not in the task']]} />
            <Text className="py-2 text-start font-normal text-sm leading-5 text-ink-2">Hidden again at {when(t.private.until)}. The family can see that you looked, and why.</Text>
          </View>
        ) : asking ? (
          <View className="mt-2 gap-3 bg-soft p-4" style={{ borderRadius: 18 }}>
            <TextField label="Why do you need it?" value={reason} onChangeText={setReason} maxLength={300} style={{ backgroundColor: colors.white }} />
            <Text className="text-start font-normal text-sm leading-5 text-ink-2">Shows the date of birth and insurance number for 15 minutes. The family sees your reason.</Text>
            <InlineError error={open.error} />
            <View className="flex-row gap-2.5"><ActionButton quiet label="Cancel" onPress={() => setAsking(false)} /><ActionButton busy={open.isPending} label="Show them" onPress={() => open.mutate()} /></View>
          </View>
        ) : <TextButton icon="lock" label="See the values themselves" onPress={() => setAsking(true)} />}
      </Part>

      {t.exchange.length > 0 && (
        <Part title="What was said">
          {t.exchange.map((x, i) => (
            <View key={i} className="border-b border-rule py-2.5">
              <Text className="text-start font-semibold text-[13px] text-ink-2">{x.direction === 'out' ? 'Usra' : x.direction === 'in' ? plain(t.clinic ?? 'The clinic') : 'Note'} · {when(x.at)}</Text>
              <Text className="text-start font-normal text-[15px] leading-[21px] text-ink">{x.text}</Text>
            </View>
          ))}
        </Part>
      )}

      {t.canPropose && (
        <Part title="Suggest another time" note="This only asks the family. Nothing is booked until they say yes.">
          {t.times.length === 0 && <Text className="text-start font-normal text-[15px] text-ink-2">No free times found.</Text>}
          <View accessibilityRole="radiogroup" className="gap-2">
            {t.times.map((s) => {
              const on = s.slotId === slot;
              return (
                <PressableFeedback key={s.slotId} onPress={() => setSlot(s.slotId)} accessibilityRole="radio" aria-checked={on} className={`min-h-[56px] justify-center px-4 py-2 ${on ? 'bg-wine' : 'bg-soft'}`} style={{ borderRadius: 14 }}>
                  <Text className={`text-start font-bold text-[15px] ${on ? 'text-white' : 'text-ink'}`}>{when(s.startsAt)}</Text>
                  <Text className={`text-start font-normal text-sm ${on ? 'text-white' : 'text-ink-2'}`}>{plain(s.clinic)}</Text>
                </PressableFeedback>
              );
            })}
          </View>
          <InlineError error={suggest.error} />
          {slot && <View className="flex-row pt-3"><ActionButton busy={suggest.isPending} label="Suggest it to the family" onPress={() => suggest.mutate()} /></View>}
        </Part>
      )}

      <Part title="Or write to the family" note="The task goes back to them with your message.">
        <View className="gap-3">
          <TextField label="Message" value={text} onChangeText={setText} multiline maxLength={500} style={{ minHeight: 84, paddingVertical: 14, textAlignVertical: 'top' }} />
          <InlineError error={reply.error} />
          <View className="flex-row"><ActionButton quiet busy={reply.isPending} label="Send and hand back" onPress={() => reply.mutate()} /></View>
        </View>
      </Part>
    </>
  );
}

/** OP1: what a person at Usra sees after signing in. They have no family of their own here. */
export function Operator({ me }: { me: Me }) {
  const { top, bottom } = useSafeAreaInsets();
  const { signOut } = useSession();
  const client = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  const queue = useQuery({ queryKey: ['ops'], queryFn: () => api<{ items: OpsItem[] }>('/ops'), refetchInterval: 15_000 });
  const claim = useMutation({ mutationFn: (id: string) => api(`/ops/${id}/claim`, { body: {} }), onSuccess: async (_, id) => { setOpen(id); await client.invalidateQueries({ queryKey: ['ops'] }); } });
  const row = (x: OpsItem) => (
    <PressableFeedback key={x.id} onPress={() => (x.mine ? setOpen(x.id) : claim.mutate(x.id))} isDisabled={claim.isPending || (x.claimed && !x.mine)} accessibilityRole="button" className="mb-3 gap-1.5 bg-soft p-4" style={{ borderRadius: 18 }}>
      <Text className="text-start font-bold text-[17px] leading-[22px] text-ink">{x.title}</Text>
      <Text className="text-start font-normal text-sm leading-5 text-ink-2">For {x.personName} · asked {when(x.askedAt)}</Text>
      {x.note && <Text className="text-start font-normal text-[15px] leading-[21px] text-ink">“{x.note}”</Text>}
      <View className="flex-row"><Tag tone={x.mine ? 'ok' : x.claimed ? 'soft' : 'need'} text={x.mine ? 'You’re helping' : x.claimed ? 'Someone is helping' : 'Waiting. Open to help'} /></View>
    </PressableFeedback>
  );
  return (
    <View className="flex-1 bg-white">
      <ScrollView key={open ?? 'list'} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: top + 14, paddingBottom: bottom + 32 }}>
        {open ? <Open id={open} onBack={() => setOpen(null)} /> : (
          <>
            <Title note="Families asked for a person’s help with these. You can suggest and reply. Only the family approves.">Requests for help</Title>
            <View className="px-5 pt-5">
              {queue.isPending ? <Loading /> : queue.isError ? <ErrorNote error={queue.error} onRetry={() => queue.refetch()} /> : queue.data.items.length === 0
                ? <Text className="text-start font-normal text-base text-ink-2">Nobody is waiting.</Text> : queue.data.items.map(row)}
              <InlineError error={claim.error} />
            </View>
            <View className="px-5 pt-8">
              <Text className="text-start font-normal text-sm text-ink-2">{me.user.name ?? 'Usra team'} · signed in as {me.user.email}</Text>
              <TextButton label="Sign out" onPress={signOut} />
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}
