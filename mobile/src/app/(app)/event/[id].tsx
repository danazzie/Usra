import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { EventDetail } from '@/api/types';
import { EventForm } from '@/components/event-form';
import { RecordRow } from '@/components/record-row';
import { ActionButton, Facts, ForPerson, PushedScreen, Title } from '@/components/screen';
import { ErrorState, InlineError, Loading } from '@/components/states';
import { HelperPass, OpenChange, VisitQuestions, WhatToBring, VisitSection } from '@/components/visit';
import { clock, dayLabel, useToday } from '@/state/people';
import { section } from '@/theme/web';

export default function EventScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const client = useQueryClient();
  const today = useToday();
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const event = useQuery({ queryKey: ['event', id], queryFn: () => api<EventDetail>(`/events/${id}`) });
  const change = useMutation({
    mutationFn: (status: string) => api(`/events/${id}`, { method: 'PATCH', body: { status } }),
    onSuccess: async () => { await client.invalidateQueries(); router.back(); },
  });
  // BK1: a recommended check-up that isn't booked yet. Usra finds places and times; nothing is booked without an OK.
  const book = useMutation({
    mutationFn: () => api<{ id: string }>('/tasks/booking', { body: { personId: event.data!.personId, eventId: id } }),
    onSuccess: async ({ id: taskId }) => { await client.invalidateQueries({ queryKey: ['tasks'] }); router.push(`/task/${taskId}`); },
  });
  // BK5: for what Usra booked, the clinic is told too. This only prepares it: the next screen asks.
  const ask = useMutation({
    mutationFn: (what: 'change' | 'cancel') => api<{ id: string }>(`/events/${id}/booking`, { body: { do: what } }),
    onSuccess: async ({ id: taskId }) => {
      await Promise.all([client.invalidateQueries({ queryKey: ['tasks'] }), client.invalidateQueries({ queryKey: ['event', id] })]);
      router.push(`/task/${taskId}`);
    },
  });
  if (event.isPending) return <PushedScreen><Loading /></PushedScreen>;
  if (event.isError) return <ErrorState error={event.error} onRetry={() => event.refetch()} />;
  const e = event.data;
  if (editing) {
    return (
      <PushedScreen onClose={() => setEditing(false)}>
        <ForPerson who={e.personId} />
        <Title note={e.source ? 'Only your family’s calendar changes. The document stays as it is, and nobody at the clinic is told.' : 'Only your family’s calendar changes. Nobody at the clinic is told.'}>Change it</Title>
        <EventForm event={e} onDone={() => setEditing(false)} />
      </PushedScreen>
    );
  }
  const recommended = /\(recommended\)$/i.test(e.title) && e.status === 'scheduled';
  const booked = e.booking && (e.booking.canMove || e.booking.canCancel) ? e.booking : null;
  const visit = ['appointment', 'follow_up'].includes(e.kind) && !recommended;
  const when = `${dayLabel(e.date, today)}${e.time ? `, ${clock(e.time)}${e.endTime ? ` to ${clock(e.endTime)}` : ''}` : ''}`;
  return (
    <PushedScreen
      footer={cancelling ? (
        <View accessibilityLiveRegion="polite" className="flex-1 gap-3">
          <Text className="text-start font-semibold text-[15px] leading-[21px] text-ink">Cancel this? It leaves your family’s calendar. Usra doesn’t tell the clinic, so call them if it was booked.</Text>
          <View className="flex-row gap-2.5">
            <ActionButton quiet label="Keep it" onPress={() => setCancelling(false)} />
            <ActionButton busy={change.isPending} label={change.isPending ? 'Cancelling…' : 'Yes, cancel it'} onPress={() => change.mutate('cancelled')} />
          </View>
        </View>
      ) : booked ? (
        <>
          {booked.canCancel && <ActionButton quiet busy={ask.isPending} label="Cancel it" onPress={() => ask.mutate('cancel')} />}
          {booked.canMove && <ActionButton busy={ask.isPending} label="Move it" onPress={() => ask.mutate('change')} />}
        </>
      ) : recommended && e.canEdit ? (
        <>
          <ActionButton quiet label="Cancel it" onPress={() => setCancelling(true)} />
          <ActionButton busy={book.isPending} label="Ask Usra to book it" onPress={() => book.mutate()} />
        </>
      ) : e.canEdit && e.status === 'scheduled' && !e.repeats ? (
        <>
          <ActionButton quiet label="Cancel it" onPress={() => setCancelling(true)} />
          <ActionButton busy={change.isPending} label="Mark as done" onPress={() => change.mutate('done')} />
        </>
      ) : undefined}
    >
      <ForPerson who={e.personId} />
      <Title>{e.title}</Title>
      <View className="px-5 pt-4">
        <Facts rows={[
          ['When', when],
          ...(e.place ? [['Where', e.place] as [string, string]] : []),
          ...(e.repeats ? [['Repeats', /WEEKLY/.test(e.repeats) ? 'Every week' : /DAILY/.test(e.repeats) ? 'Every day' : /MONTHLY/.test(e.repeats) ? 'Every month' : 'Every year'] as [string, string]] : []),
          ['Status', e.status === 'done' ? 'Done' : e.status === 'cancelled' ? 'Cancelled' : 'Planned'],
        ]} />
        {e.notes && <Text className="pt-4 text-start font-normal text-[15px] leading-[22px] text-ink">{e.notes}</Text>}
        {recommended && <Text className="pt-4 text-start font-semibold text-[15px] leading-[22px] text-wait-ink">Not booked yet. Usra can find places and times; nothing is booked until you approve it.</Text>}
        {e.canEdit && e.status === 'scheduled' && !e.repeats && !booked && (
          <PressableFeedback onPress={() => setEditing(true)} accessibilityRole="button" className="mt-2 min-h-11 justify-center self-start">
            <Text className="font-bold text-[15px] text-wine">Change the details</Text>
          </PressableFeedback>
        )}
        {booked && <Text className="pt-4 text-start font-normal text-sm leading-5 text-ink-2">Usra can move or cancel this with {booked.clinic}. You see the message first, and nothing is sent until you approve it.</Text>}
        <InlineError error={change.error ?? book.error ?? ask.error} />
      </View>
      {booked?.openTask && <OpenChange task={booked.openTask} />}
      <WhatToBring event={e} />
      {(visit || e.questions.length > 0) && <VisitQuestions event={e} />}
      {visit && e.canEdit && e.status !== 'cancelled' && (e.past || e.status === 'done') && (
        <VisitSection title="After the visit">
          <RecordRow title="Add the visit summary" note="Usra reads it and lists what to arrange next" href={{ pathname: '/add', params: { person: e.personId } }} last />
        </VisitSection>
      )}
      <HelperPass event={e} when={`${dayLabel(e.date, today)}${e.time ? `, ${clock(e.time)}` : ''}`} />
      {e.source && (
        <View className="px-5 pt-6">
          <Text accessibilityRole="header" {...section} className="mb-1 text-start font-bold text-[17px] text-ink">Where this came from</Text>
          <RecordRow title={e.source.title ?? 'Document'} note="Open the document" href={`/document/${e.source.documentId}`} last />
        </View>
      )}
    </PushedScreen>
  );
}
