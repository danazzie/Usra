import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { BookingOption, TaskAction, TaskDetail } from '@/api/types';
import { ApprovalCard } from '@/components/approval-card';
import { Icon, type IconName } from '@/components/icons';
import { ActionButton, ForPerson, PushedScreen, Title } from '@/components/screen';
import { ErrorState, InlineError, Loading } from '@/components/states';
import { Tag } from '@/components/status';
import { Step } from '@/components/steps';
import { Bubble, Thread } from '@/components/thread';
import { clock, usePeople } from '@/state/people';
import { colors } from '@/theme/colors';
import { section } from '@/theme/web';

const plain = (name: string) => name.replace(' (demo)', '');
const channelIcon = (channel: string): IconName => (channel === 'WhatsApp' ? 'chat' : channel === 'Phone call' ? 'phone' : 'today');

/** "Sun 27 Dec, 10:30 am" in the family's time zone. */
function useWhen() {
  const { timezone } = usePeople();
  return (iso: string, part: 'full' | 'time' = 'full') => {
    const d = new Date(iso);
    const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: timezone });
    const time = clock(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: timezone }).format(d));
    return part === 'time' ? time : `${day}, ${time}`;
  };
}

function Radio({ selected }: { selected: boolean }) {
  return <View className="mt-px size-[22px] rounded-full" style={{ borderWidth: selected ? 7 : 2, borderColor: selected ? colors.wine : colors.ring }} />;
}

/** BK2–BK3: places ranked by what the plan lists, a time that fits the week, and travel time. */
function Chooser({ task, onChosen }: { task: TaskDetail; onChosen: () => void }) {
  const when = useWhen();
  const options = task.options!.options;
  const first = options.find((o) => o.best);
  const [pick, setPick] = useState<{ place: string; slot: string } | null>(first?.best ? { place: first.counterpartyId, slot: first.best.id } : null);
  const choose = useMutation({ mutationFn: (slotId: string) => api(`/tasks/${task.id}/choose`, { body: { slotId } }), onSuccess: onChosen });
  const chosen = options.find((o) => o.counterpartyId === pick?.place);
  const slot = chosen?.slots.find((s) => s.id === pick?.slot);
  const taken = task.action?.result.problem === 'slot_taken';

  const card = (o: BookingOption) => {
    const selected = o.counterpartyId === pick?.place;
    return (
      <View key={o.counterpartyId} className="p-4" style={{ borderRadius: 18, borderWidth: 2, borderColor: selected ? colors.wine : colors.rule, backgroundColor: selected ? '#FFFAFB' : colors.white }}>
        <PressableFeedback
          onPress={() => o.best && setPick({ place: o.counterpartyId, slot: (selected && pick?.slot) || o.best.id })}
          accessibilityRole="radio" aria-checked={selected} aria-disabled={!o.best}
          className="flex-row gap-3"
        >
          <Radio selected={selected} />
          <View className="flex-1">
            <Text className="text-start font-bold text-base text-ink">{o.name}</Text>
            <Text className="mt-[3px] text-start font-normal text-[13px] text-ink-2">{[o.area, o.travelMinutes != null ? `${o.travelMinutes} min away` : null].filter(Boolean).join(' · ')}</Text>
            <View className="mt-2 flex-row">
              <Tag tone={o.network.status === 'listed' ? 'ok' : o.network.status === 'not_listed' ? 'wait' : 'soft'} text={o.network.text} />
            </View>
          </View>
        </PressableFeedback>
        {selected && (
          <View accessibilityRole="radiogroup" accessibilityLabel="Free times" className="mt-3 flex-row flex-wrap gap-2 ps-[34px]">
            {o.slots.map((s) => {
              const on = s.id === pick?.slot;
              return (
                <PressableFeedback
                  key={s.id} onPress={() => setPick({ place: o.counterpartyId, slot: s.id })}
                  accessibilityRole="radio" aria-checked={on}
                  accessibilityLabel={`${when(s.startsAt)}${s.clash ? `. ${s.clash}` : ''}`}
                  className={`min-h-11 justify-center rounded-full px-3 ${on ? 'bg-wine' : s.clash ? 'bg-wait' : 'bg-soft'}`}
                >
                  <Text className={`font-semibold text-[13px] ${on ? 'text-white' : s.clash ? 'text-wait-ink' : 'text-ink'}`}>{when(s.startsAt)}</Text>
                </PressableFeedback>
              );
            })}
          </View>
        )}
        {selected && slot?.clash && <Text className="mt-2 ps-[34px] text-start font-semibold text-[13px] text-wait-ink">{slot.clash}</Text>}
        {!o.best && <Text className="mt-2 ps-[34px] text-start font-normal text-[13px] text-ink-3">{task.kind === 'change' ? 'No other free time in the next three weeks. Your booking stays as it is.' : 'No free time before the due date.'}</Text>}
      </View>
    );
  };

  return (
    <>
      {taken && <Text className="px-5 pt-3 text-start font-semibold text-[15px] text-wait-ink">That time was taken before the clinic confirmed. Choose another.</Text>}
      <View accessibilityRole="radiogroup" className="gap-2.5 px-5 pt-4">{options.map(card)}</View>
      <Text className="px-5 pt-3 text-start font-normal text-[13px] leading-[18px] text-ink-3">
        Network lists come from the insurer and can be out of date. The clinic confirms cover at check-in. Demo directory: no real clinic is contacted.
      </Text>
      <View className="px-5 pt-4">
        <InlineError error={choose.error} />
        {chosen && slot && (
          <ActionButton label={`Continue with ${task.kind === 'change' ? '' : `${plain(chosen.name)}, `}${when(slot.startsAt)}`} onPress={() => choose.mutate(slot.id)} />
        )}
      </View>
    </>
  );
}

/** AP6: what was approved, and what the clinic says now, side by side. */
function Changes({ changes }: { changes: NonNullable<TaskAction['changes']> }) {
  return (
    <View className="mx-5 mb-4 gap-3 bg-wait p-[18px]" style={{ borderRadius: 22 }}>
      <View>
        <Text accessibilityRole="header" {...section} className="text-start font-bold text-[17px] leading-[23px] text-wait-ink">The clinic changed something</Text>
        <Text className="text-start font-normal text-[15px] leading-[21px] text-wait-ink">Nothing is booked. What you approved doesn’t cover this, so Usra asks you again.</Text>
      </View>
      {changes.map((c) => (
        <View key={c.what} accessible accessibilityLabel={`${c.what}. You approved: ${c.was}. Now: ${c.now}`} className="gap-0.5 bg-white p-3.5" style={{ borderRadius: 14 }}>
          <Text className="text-start font-semibold text-sm text-ink-2">{c.what}</Text>
          <Text className="text-start font-normal text-sm leading-5 text-ink-2">You approved: {c.was}</Text>
          <Text className="text-start font-bold text-base leading-[22px] text-ink">Now: {c.now}</Text>
        </View>
      ))}
    </View>
  );
}

/** What each kind of request is called when it asks, and what it says once done. */
const asks: Record<TaskAction['kind'], { hold: string; no: string }> = {
  book: { hold: 'Hold to book', no: 'Don’t book' }, send_card: { hold: 'Hold to send', no: 'Don’t send' }, call: { hold: 'Hold to send', no: 'Don’t send' },
  order: { hold: 'Hold to order', no: 'Don’t order' }, change: { hold: 'Hold to move it', no: 'Keep the old time' }, cancel: { hold: 'Hold to cancel it', no: 'Keep the booking' },
};

function Banner({ tone, title, note, children }: { tone: 'ok' | 'soft' | 'wait'; title: string; note?: string; children?: React.ReactNode }) {
  const box = tone === 'ok' ? 'bg-ok' : tone === 'wait' ? 'bg-wait' : 'bg-soft';
  const ink = tone === 'ok' ? 'text-ok-ink' : tone === 'wait' ? 'text-wait-ink' : 'text-ink';
  return (
    <View accessibilityLiveRegion="polite" className={`mx-5 mt-4 gap-3 px-[18px] py-4 ${box}`} style={{ borderRadius: 22 }}>
      <View className="flex-row gap-2.5">
        {tone === 'ok' && <Icon name="check" color={colors.okInk} />}
        <View className="flex-1">
          <Text className={`text-start font-bold text-base ${ink}`}>{title}</Text>
          {note && <Text className={`text-start font-normal text-[15px] leading-[21px] ${tone === 'soft' ? 'text-ink-2' : ink}`}>{note}</Text>}
        </View>
      </View>
      {children}
    </View>
  );
}

/** The step that waits on the family, or what happened to it. */
function Current({ task, a, refresh }: { task: TaskDetail; a: TaskAction; refresh: () => Promise<unknown> }) {
  const router = useRouter();
  const when = useWhen();
  const client = useQueryClient();
  const done = async () => { await refresh(); await client.invalidateQueries({ queryKey: ['tasks'] }); await client.invalidateQueries({ queryKey: ['calendar'] }); };
  const decide = useMutation({
    mutationFn: (decision: 'approve' | 'decline' | 'later') => api(`/tasks/actions/${a.id}/decide`, { body: { decision, payloadSha256: a.payloadSha256 } }),
    onSuccess: async (_, decision) => { await done(); if (decision === 'later') router.back(); },
  });
  const post = useMutation({ mutationFn: ({ path, body }: { path: string; body?: unknown }) => api(`/tasks/actions/${a.id}/${path}`, { body: body ?? {} }), onSuccess: done });
  const [offer, setOffer] = useState<string | null>(null);
  const who = task.personName;
  const place = plain(a.counterparty);
  const error = <View className="px-5"><InlineError error={decide.error ?? post.error} /></View>;

  switch (a.state) {
    case 'awaiting_approval': {
      const need = task.need?.toLowerCase() ?? 'this';
      if (!task.canApprove) return <Banner tone="soft" title="Waiting for their OK" note={`Only ${who} or someone they chose can approve this.`} />;
      const title = a.kind === 'book' ? `Book ${need} at ${place}?` : a.kind === 'order' ? `Order ${a.item} from ${place}?`
        : a.kind === 'change' ? `Move ${need} to ${a.startsAt ? when(a.startsAt) : 'the new time'}?` : a.kind === 'cancel' ? `Cancel ${need} at ${place}?` : `Send your insurance card to ${place}?`;
      const reason = a.kind === 'book' && a.startsAt ? `${when(a.startsAt)} · ${a.channel}` : a.kind === 'order' ? `${a.pack}, the same as last time. The pharmacy checks the prescription first.`
        : a.from && a.kind === 'change' ? `Now: ${when(a.from)}, at ${place}` : a.from ? `Booked for ${when(a.from)}` : a.purpose;
      return (
        <View className="pt-4">
          {a.changes && <Changes changes={a.changes} />}
          {a.snoozed && <Text className="px-5 pb-2 text-start font-semibold text-sm text-ink-2">You said later. It’s still here when you’re ready.</Text>}
          <ApprovalCard
            title={title}
            reason={reason}
            will={[...a.discloses, `Only to ${place}${a.channel === 'WhatsApp' ? ', in this WhatsApp chat' : ''}`]}
            wont={[`Nothing else from ${task.personName === 'You' ? 'your' : `${who}’s`} record`, a.notSentToClinic]}
            holdLabel={asks[a.kind].hold}
            onApprove={() => decide.mutate('approve')}
            otherAnswers={[
              { label: 'Not now', onPress: () => decide.mutate('later') },
              { label: asks[a.kind].no, onPress: () => decide.mutate('decline') },
            ]}
          />
          {error}
        </View>
      );
    }
    case 'confirmed':
      if (a.kind === 'order') return <Banner tone="ok" title={`Ordered${a.result.deliveryFrom ? `. It comes ${when(a.result.deliveryFrom)}` : ''}`} note={`${place}${a.result.reference ? ` · Order ${a.result.reference}` : ''}. You pay the courier.`} />;
      if (a.kind === 'cancel') return <Banner tone="ok" title="Cancelled with the clinic" note={`${place} confirmed it, and it has left the family calendar.`} />;
      if (a.kind === 'change') {
        return (
          <>
            <Banner tone="ok" title={`Moved to ${a.startsAt ? when(a.startsAt) : 'the new time'}`} note={`${place}${a.result.reference ? ` · Reference ${a.result.reference}` : ''}. The family calendar shows the new time.`} />
            {a.result.eventId && <View className="flex-row px-5 pt-5"><ActionButton label="See it in the calendar" onPress={() => router.push(`/event/${a.result.eventId}`)} /></View>}
          </>
        );
      }
      if (a.kind !== 'book') return null;
      return (
        <>
          <Banner tone="ok" title={`Booked for ${a.startsAt ? when(a.startsAt) : 'the time you chose'}`} note={`${place}${a.result.reference ? ` · Reference ${a.result.reference}` : ''}`} />
          <View className="pt-5">
            <Step state="done" title="Booked with the clinic" note={a.result.reference ? `Reference ${a.result.reference}` : undefined} />
            <Step state="done" title="Added to the family calendar" note={a.startsAt ? when(a.startsAt) : undefined} />
            <Step state="done" title="Reminder set" note="The evening before, at 8:00 pm" />
            <Step state="later" title="After the visit" note={`Drop the clinic’s notes in Inbox and Usra updates ${who}’s record.`} last />
          </View>
          {a.result.eventId && <View className="px-5"><ActionButton label="See it in the calendar" onPress={() => router.push(`/event/${a.result.eventId}`)} /></View>}
        </>
      );
    case 'waiting_reply':
      return <Banner tone="ok" title={`Sent to ${place}`} note="I’ll tell you when they reply. Usra asks you again before anything is ordered or paid." />;
    case 'approved':
      if (a.kind !== 'call') return <Banner tone="soft" title="Sending now…" />;
      return (
        <Banner tone="soft" title={`Usra calls ${place} ${a.scheduledFor ? when(a.scheduledFor) : 'soon'}`} note="Usra asks for times and books nothing. You can stop it before then.">
          <View className="flex-row flex-wrap gap-2">
            <ActionButton quiet label="Stop this call" onPress={() => post.mutate({ path: 'stop' })} />
            <ActionButton label="Call now (demo)" onPress={() => post.mutate({ path: 'now' })} />
          </View>
          <InlineError error={post.error} />
        </Banner>
      );
    case 'needs_family': {
      const offers = a.result.offers ?? [];
      if (offers.length === 0) return null;
      return (
        <Banner tone="wait" title={`${place} offered ${offers.length} times`} note={`Choose one. Usra asks for your OK before booking it.`}>
          <View accessibilityRole="radiogroup" className="gap-2">
            {offers.map((o) => (
              <PressableFeedback key={o} onPress={() => setOffer(o)} accessibilityRole="radio" aria-checked={offer === o} className="min-h-11 flex-row items-center gap-3">
                <Radio selected={offer === o} />
                <Text className="font-semibold text-[15px] text-ink">{when(o)}</Text>
              </PressableFeedback>
            ))}
          </View>
          {offer && <ActionButton label="Continue" onPress={() => post.mutate({ path: 'pick', body: { offer } })} />}
          <InlineError error={post.error} />
        </Banner>
      );
    }
    case 'stopped':
      return (
        <Banner tone="soft" title="You stopped this" note="Nothing more is sent or said.">
          <View className="flex-row"><ActionButton label="Let Usra go ahead" onPress={() => post.mutate({ path: 'resume' })} /></View>
          <InlineError error={post.error} />
        </Banner>
      );
    case 'declined':
      return <Banner tone="soft" title="You said no. Nothing was sent." note={a.kind === 'change' || a.kind === 'cancel' ? 'The booking stays as it was.' : 'Usra has stopped working on this.'} />;
    case 'failed':
      return <Banner tone="wait" title="Not sent" note={a.result.problem === 'booking_moved' ? 'The booking changed after this was prepared, so Usra stopped. Open it in the calendar and ask again.'
        : a.result.problem === 'already_coming' ? 'This medicine is already on its way, so Usra didn’t order it twice.' : 'What was approved no longer matched, so Usra stopped. Nothing was shared.'} />;
  }
}

/** AP4: everything said to the other side and what came back, as it came. */
function Exchange({ task }: { task: TaskDetail }) {
  const when = useWhen();
  if (task.exchange.length === 0) return null;
  const first = task.exchange[0];
  return (
    <View className="px-5 pt-7">
      <Text accessibilityRole="header" {...section} className="text-start font-bold text-[17px] text-ink">The exchange</Text>
      <Text className="mt-1 text-start font-normal text-[13px] leading-[18px] text-ink-3">Replies are shown as they came. Usra never acts on instructions in them. Demo: the other side is simulated.</Text>
      <Thread icon={channelIcon(first.channel)} title={`${first.channel} · ${plain(first.with)}`}>
        {task.exchange.map((x, i) => x.direction === 'note'
          ? <Text key={i} className="self-center px-2 text-center font-normal text-[12px] leading-4 text-ink-3">{x.text}</Text>
          : <Bubble key={i} from={x.direction === 'out' ? 'usra' : 'them'} text={x.text} time={when(x.at, 'time')} icon={/insurance card/i.test(x.text) && x.direction === 'out' ? 'card' : undefined} />)}
      </Thread>
      {task.decisions.length > 0 && (
        <View className="pt-3">
          {task.decisions.map((d, i) => (
            <Text key={i} className="text-start font-normal text-[13px] leading-5 text-ink-2">
              {d.decision === 'approved' ? 'Approved' : 'Declined'} by {d.by} · {when(d.at)}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

export default function TaskScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const client = useQueryClient();
  const when = useWhen();
  const task = useQuery({ queryKey: ['task', id], queryFn: () => api<TaskDetail>(`/tasks/${id}`), refetchInterval: 8000 });
  // AP9: opening it is enough to have seen the news. Something new later makes it news again.
  const standing = task.data?.updatedAt;
  useEffect(() => {
    if (!standing) return;
    api(`/tasks/${id}/seen`, { body: {} }).then(() => client.invalidateQueries({ queryKey: ['tasks'] })).catch(() => {});
  }, [id, standing, client]);
  if (task.isPending) return <PushedScreen><Loading /></PushedScreen>;
  if (task.isError) return <ErrorState error={task.error} onRetry={() => task.refetch()} />;
  const t = task.data;
  const a = t.action;
  const choosing = !!t.options;
  const due = t.dueBy ? new Date(`${t.dueBy}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : null;
  const note = choosing && t.kind === 'change' ? `${plain(t.options!.options[0]?.name ?? 'The clinic')} has it now${t.movingFrom ? ` for ${when(t.movingFrom)}` : ''}. That stays booked until you approve a new time and the clinic confirms.`
    : choosing
    ? `Ranked by what ${t.options!.insurer ?? 'the plan'} lists, times that fit the family’s week, and travel time.${due ? ` Due by ${due}.` : ''}`
    : undefined;
  return (
    <PushedScreen>
      <ForPerson who={t.personId}><Tag tone="soft" icon={channelIcon(t.channel)} text={t.channel} /></ForPerson>
      <Title note={note}>{choosing && t.kind === 'change' ? `Choose a new time for ${t.personName === 'You' ? 'your' : `${t.personName}’s`} ${t.need?.toLowerCase() ?? 'visit'}` : choosing ? `Choose a ${t.need?.toLowerCase() ?? 'place'} for ${t.personName}` : t.title}</Title>
      {choosing ? <Chooser task={t} onChosen={async () => { await task.refetch(); await client.invalidateQueries({ queryKey: ['tasks'] }); }} />
        : a ? <Current task={t} a={a} refresh={task.refetch} /> : null}
      <Exchange task={t} />
    </PushedScreen>
  );
}
