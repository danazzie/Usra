import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { EventDetail } from '@/api/types';
import { CheckRow } from '@/components/check-row';
import { Icon } from '@/components/icons';
import { ActionButton } from '@/components/screen';
import { fullLink, SendLink } from '@/components/secret-link';
import { Pill, TextButton } from '@/components/small-button';
import { InlineError } from '@/components/states';
import { TextField } from '@/components/text-field';
import { clock, dayLabel, isoDay, usePeople, useToday } from '@/state/people';
import { colors } from '@/theme/colors';
import { section } from '@/theme/web';

const white = { backgroundColor: '#FFFFFF' };

export function VisitSection({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <View className="px-5 pt-7">
      <Text accessibilityRole="header" {...section} className="text-start font-bold text-[17px] text-ink">{title}</Text>
      {note && <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{note}</Text>}
      {children}
    </View>
  );
}

function useEventChange<T = void>(eventId: string, send: (value: T) => Promise<unknown>, onDone?: () => void) {
  const client = useQueryClient();
  return useMutation({ mutationFn: send, onSuccess: async () => { await client.invalidateQueries({ queryKey: ['event', eventId] }); onDone?.(); } });
}

/** BK5: a move or a cancellation that is already waiting for an answer. */
export function OpenChange({ task }: { task: NonNullable<NonNullable<EventDetail['booking']>['openTask']> }) {
  const router = useRouter();
  return (
    <PressableFeedback onPress={() => router.push(`/task/${task.id}`)} accessibilityRole="button" className="mx-5 mt-4 min-h-[56px] flex-row items-center gap-3 bg-wait p-4" style={{ borderRadius: 18 }}>
      <View className="flex-1">
        <Text className="text-start font-bold text-base leading-[21px] text-wait-ink">{task.kind === 'change' ? 'You asked to move this' : 'You asked to cancel this'}</Text>
        <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink">It waits for you. Until then the booking stays as it is.</Text>
      </View>
      <Icon name="chevron" color={colors.waitInk} size={18} />
    </PressableFeedback>
  );
}

/** BK6: in the clinic's own words, with where it says so. */
export function WhatToBring({ event }: { event: EventDetail }) {
  const router = useRouter();
  if (event.bring.length === 0) return null;
  return (
    <VisitSection title="Before you go">
      {event.bring.map((b, i) => {
        const last = i === event.bring.length - 1;
        const className = `min-h-[56px] flex-row items-center gap-3 py-3 ${last ? '' : 'border-b border-rule'}`;
        const body = (
          <>
            <View className="flex-1">
              <Text className="text-start font-semibold text-base leading-[21px] text-ink">{b.text}</Text>
              <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">From {b.from}</Text>
            </View>
            {b.documentId && <Icon name="chevron" color={colors.ink3} size={18} />}
          </>
        );
        return b.documentId
          ? <PressableFeedback key={i} onPress={() => router.push(`/document/${b.documentId}`)} accessibilityRole="button" className={className}>{body}</PressableFeedback>
          : <View key={i} className={className}>{body}</View>;
      })}
    </VisitSection>
  );
}

/** Questions to ask, kept with the visit and ticked off in the room. */
export function VisitQuestions({ event }: { event: EventDetail }) {
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const path = `/events/${event.id}/questions`;
  const add = useEventChange(event.id, () => api(path, { body: { text: text.trim() } }), () => setText(''));
  const tick = useEventChange<{ id: string; asked: boolean }>(event.id, ({ id, asked }) => api(`${path}/${id}`, { method: 'PATCH', body: { asked } }));
  const remove = useEventChange<string>(event.id, (id) => api(`${path}/${id}`, { method: 'DELETE' }));
  const upcoming = event.status === 'scheduled' && !event.past;
  if (!event.canEdit || (!upcoming && event.questions.length === 0)) return null;
  return (
    <VisitSection title="Questions for the doctor" note={event.questions.length ? 'Tick each one once you have asked it.' : 'Write them down now, and have them ready in the room.'}>
      {event.questions.map((q) => (
        <CheckRow
          key={q.id} struck on={q.asked} title={q.text} onPress={() => !tick.isPending && tick.mutate({ id: q.id, asked: !q.asked })}
          end={(
            <PressableFeedback onPress={() => !remove.isPending && remove.mutate(q.id)} accessibilityRole="button" accessibilityLabel={`Remove: ${q.text}`} className="size-11 items-center justify-center">
              <Icon name="close" color={colors.ink2} size={18} />
            </PressableFeedback>
          )}
        />
      ))}
      <InlineError error={tick.error ?? remove.error} />
      {upcoming && (adding ? (
        <View className="mt-3 gap-3 bg-soft p-4" style={{ borderRadius: 18 }}>
          <TextField label="Your question" value={text} onChangeText={setText} maxLength={300} multiline autoFocus style={[white, { paddingVertical: 14 }]} />
          <InlineError error={add.error} />
          <View className="flex-row gap-2.5">
            <ActionButton quiet label="Close" onPress={() => { setAdding(false); setText(''); }} />
            <ActionButton busy={add.isPending || !text.trim()} label={add.isPending ? 'Saving…' : 'Save'} onPress={() => add.mutate()} />
          </View>
        </View>
      ) : <TextButton icon="plus" label="Add a question" onPress={() => setAdding(true)} />)}
    </VisitSection>
  );
}

/** A driver or nanny gets the time, the place and what to bring. Nothing about health. */
export function HelperPass({ event, when }: { event: EventDetail; when: string }) {
  const { name, timezone } = usePeople();
  const today = useToday();
  const [making, setMaking] = useState(false);
  const [helper, setHelper] = useState('');
  const [bring, setBring] = useState('');
  const [note, setNote] = useState('');
  const [link, setLink] = useState<{ id: string; url: string } | null>(null);
  const [tried, setTried] = useState(false);
  const [ending, setEnding] = useState<string | null>(null);
  const close = () => { setMaking(false); setLink(null); setHelper(''); setBring(''); setNote(''); setTried(false); };
  const make = useEventChange(event.id, async () => {
    const made = await api<{ id: string; path: string }>(`/events/${event.id}/passes`, { body: { helper: helper.trim(), ...(bring.trim() ? { bring: bring.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) } });
    setLink({ id: made.id, url: fullLink(made.path) });
  });
  const cancel = useEventChange<string>(event.id, async (id) => {
    await api(`/events/${event.id}/passes/${id}`, { method: 'DELETE' });
    if (link?.id === id) close(); // its link no longer works, so stop offering it
  }, () => setEnding(null));
  const unused = event.bring.filter((b) => !bring.includes(b.text));
  const opened = (at: string) => {
    const d = new Date(at);
    return `Opened ${dayLabel(isoDay(d, timezone), today).toLowerCase() === 'today' ? 'today' : dayLabel(isoDay(d, timezone), today)}, ${clock(new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit' }).format(d))}`;
  };
  if (!event.canPass && event.passes.length === 0) return null;
  return (
    <VisitSection title="Someone else driving?" note="Send a driver or nanny the time, the place and what to bring. They see the name of the place, but not what the visit is for.">
      {event.passes.map((p) => (
        <View key={p.id} className="border-b border-rule py-3">
          <Text className="text-start font-bold text-base leading-[21px] text-ink">{p.helper}</Text>
          <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{[p.lastOpened ? opened(p.lastOpened) : 'Not opened yet', p.bring ? `Bring: ${p.bring}` : null].filter(Boolean).join(' · ')}</Text>
          {ending === p.id ? (
            <View accessibilityLiveRegion="polite" className="gap-2.5 pt-2">
              <Text className="text-start font-semibold text-[15px] leading-[21px] text-ink">Cancel this pass? The link stops working at once.</Text>
              <View className="flex-row gap-2.5">
                <ActionButton quiet label="Keep it" onPress={() => setEnding(null)} />
                <ActionButton busy={cancel.isPending} label={cancel.isPending ? 'Cancelling…' : 'Yes, cancel it'} onPress={() => cancel.mutate(p.id)} />
              </View>
            </View>
          ) : <TextButton label="Cancel this pass" hint={`Cancel the pass for ${p.helper}`} onPress={() => setEnding(p.id)} />}
        </View>
      ))}
      <InlineError error={cancel.error} />
      {link ? (
        <View accessibilityLiveRegion="polite" className="mt-3 gap-3 bg-soft p-4" style={{ borderRadius: 18 }}>
          <Text className="text-center font-semibold text-[15px] leading-[22px] text-ink">The pass is ready. Send this link to {helper.trim()}.</Text>
          <SendLink link={link.url} onDone={close} />
          <Text className="text-center font-normal text-sm leading-5 text-ink-2">It shows the new time if the visit moves, and stops working after the trip. You won’t see the link again.</Text>
        </View>
      ) : making ? (
        <View className="mt-3 gap-3 bg-soft p-4" style={{ borderRadius: 18 }}>
          <TextField label="Who is it for?" value={helper} onChangeText={setHelper} maxLength={80} placeholder="Driver" style={white} error={tried && !helper.trim() ? 'Write who it is for.' : null} />
          <TextField label="What to bring (optional)" value={bring} onChangeText={setBring} maxLength={500} style={white} />
          {unused.length > 0 && (
            <View className="gap-2">
              <Text className="text-start font-normal text-sm leading-5 text-ink-2">From the clinic. Tap to add only what the helper may know:</Text>
              <View className="flex-row flex-wrap gap-2">
                {unused.map((b) => <Pill key={b.text} white role="button" selected={false} label={b.text} onPress={() => setBring(bring.trim() ? `${bring.trim()}, ${b.text}` : b.text)} />)}
              </View>
            </View>
          )}
          <TextField label="A note (optional)" value={note} onChangeText={setNote} maxLength={500} placeholder="Call me when you arrive" style={white} />
          <View className="gap-1 bg-white p-4" style={{ borderRadius: 14 }}>
            <Text className="text-start font-semibold text-sm text-ink-2">They will see</Text>
            <Text className="text-start font-normal text-[15px] leading-[22px] text-ink">{[`Please take ${name(event.personId) === 'You' ? 'you' : name(event.personId)}`, when, event.place ?? 'Where: ask the family', bring.trim() ? `Bring: ${bring.trim()}` : null, note.trim() || null].filter(Boolean).join('\n')}</Text>
          </View>
          <InlineError error={make.error} />
          <View className="flex-row gap-2.5">
            <ActionButton quiet label="Cancel" onPress={close} />
            <ActionButton busy={make.isPending} label={make.isPending ? 'Making it…' : 'Make the pass'} onPress={() => { setTried(true); if (helper.trim()) make.mutate(); }} />
          </View>
        </View>
      ) : event.canPass && <TextButton icon="plus" label="Make a pass" onPress={() => setMaking(true)} />}
    </VisitSection>
  );
}
