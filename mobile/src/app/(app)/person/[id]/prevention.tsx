import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { PreventionItem, PreventionPage } from '@/api/types';
import { Icon } from '@/components/icons';
import { ActionButton, ForPerson, PushedScreen, Title } from '@/components/screen';
import { ErrorState, InlineError, Loading } from '@/components/states';
import { Tag } from '@/components/status';
import { TextField } from '@/components/text-field';
import { needsAttention, usePrevention } from '@/data/prevention';
import { usePeople, useToday } from '@/state/people';
import { colors } from '@/theme/colors';

/** "Tue 26 Jun 2027" */
const longDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function statusText(i: PreventionItem, whose: string) {
  switch (i.status) {
    case 'due': return i.last ? `Due since ${longDay(i.dueOn!)}` : `Not on ${whose} record`;
    case 'soon': return `Due ${longDay(i.dueOn!)}`;
    case 'later': return `Next one around ${longDay(i.dueOn!)}`;
    case 'upcoming': return `From ${longDay(i.dueOn!)}`;
    case 'no_record': return `No ${i.title.toLowerCase()} on ${whose} record yet`;
    case 'done': return `Recorded ${longDay(i.last!.date)}`;
  }
}

function Item({ item, page, whose }: { item: PreventionItem; page: PreventionPage; whose: string }) {
  const router = useRouter();
  const client = useQueryClient();
  const today = useToday();
  const [open, setOpen] = useState(item.status === 'due' || item.status === 'soon');
  const [adding, setAdding] = useState(false);
  const [date, setDate] = useState(today);
  const refresh = () => Promise.all([
    client.invalidateQueries({ queryKey: ['prevention', page.person.id] }),
    client.invalidateQueries({ queryKey: ['inbox', 'handling'] }),
    client.invalidateQueries({ queryKey: ['person', page.person.id] }),
  ]);
  const reminder = useMutation({
    mutationFn: (action: 'remind' | 'got_it' | 'stop') => api(`/people/${page.person.id}/prevention/${item.ruleId}/reminder`, { body: { action } }),
    onSuccess: refresh,
  });
  const done = useMutation({
    mutationFn: () => api(`/people/${page.person.id}/prevention/${item.ruleId}/done`, { body: { date } }),
    onSuccess: async () => { setAdding(false); await refresh(); },
  });
  const book = useMutation({
    mutationFn: () => api<{ id: string }>('/tasks/booking', { body: { personId: page.person.id, need: item.title } }),
    onSuccess: async ({ id }) => { await client.invalidateQueries({ queryKey: ['tasks'] }); router.push(`/task/${id}`); },
  });
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) && date <= today;
  const attention = needsAttention(item);
  const remindOn = item.reminder?.status === 'scheduled' ? longDay(item.reminder.remindAt.slice(0, 10)) : null;
  const actionable = page.canAct && ['due', 'soon', 'later', 'no_record'].includes(item.status);

  return (
    <View className="border-b border-rule py-3.5">
      <PressableFeedback onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} className="flex-row items-start gap-3">
        <View className={`mt-0.5 size-8 items-center justify-center rounded-full ${item.status === 'done' ? 'bg-ok' : attention ? 'bg-wait' : 'bg-soft'}`}>
          <Icon name={item.status === 'done' ? 'check' : 'clock'} color={item.status === 'done' ? colors.okInk : colors.ink2} size={15} strokeWidth={2.4} />
        </View>
        <View className="flex-1">
          <Text className="text-start font-bold text-[15.5px] leading-5 text-ink">{item.title}</Text>
          <Text className={`mt-0.5 text-start text-[13.5px] leading-[19px] ${attention ? 'font-semibold text-wait-ink' : 'font-normal text-ink-2'}`}>{statusText(item, whose)}</Text>
          {item.reminder?.status === 'acknowledged' && item.status !== 'done' && <Text className="mt-0.5 text-start font-normal text-[13px] text-ink-3">You said got it. Usra won’t remind you about this date.</Text>}
          {remindOn && <Text className="mt-0.5 text-start font-normal text-[13px] text-ink-3">Reminder set for {remindOn}</Text>}
        </View>
        <Icon name="chevron" color={colors.ink3} size={16} />
      </PressableFeedback>

      {open && (
        <View className="gap-2 ps-11 pt-2">
          <Text className="text-start font-normal text-[14.5px] leading-[21px] text-ink">{item.description}</Text>
          <Text className="text-start font-normal text-[13px] text-ink-2">{item.ages}{item.last && item.status !== 'done' ? ` · Last recorded ${longDay(item.last.date)}` : ''}</Text>
          <PressableFeedback onPress={() => void Linking.openURL(item.source.url)} accessibilityRole="link" className="min-h-9 justify-center">
            <Text className="text-start font-semibold text-[13px] text-wine">Source: {item.source.name}</Text>
          </PressableFeedback>
          {item.demo && <View className="flex-row"><Tag tone="wait" text="Demo: not yet reviewed by a clinician" /></View>}

          {actionable && !adding && (
            <View className="flex-row flex-wrap gap-2 pt-1">
              {(item.status === 'due' || item.status === 'soon') && <ActionButton label="Ask Usra to book it" onPress={() => book.mutate()} />}
              <ActionButton quiet label={item.status === 'no_record' ? 'Add the last one' : 'It’s done: add the date'} onPress={() => setAdding(true)} />
              {item.dueOn && !item.reminder && <ActionButton quiet label="Remind me" onPress={() => reminder.mutate('remind')} />}
              {attention && <ActionButton quiet label="Got it" onPress={() => reminder.mutate('got_it')} />}
              {remindOn && <ActionButton quiet label="Stop reminding" onPress={() => reminder.mutate('stop')} />}
            </View>
          )}
          {adding && (
            <View className="gap-2">
              <TextField label="When was it? (YYYY-MM-DD)" value={date} onChangeText={setDate} maxLength={10} autoCapitalize="none" placeholder="2026-03-14" />
              {!validDate && date.length === 10 && <Text className="font-semibold text-[13px] text-wait-ink">Use a real date, today or earlier.</Text>}
              <View className="flex-row gap-2">
                <ActionButton quiet label="Cancel" onPress={() => setAdding(false)} />
                {validDate && <ActionButton label="Add to the record" onPress={() => done.mutate()} />}
              </View>
            </View>
          )}
          <InlineError error={reminder.error ?? done.error ?? book.error} />
        </View>
      )}
    </View>
  );
}

function Group({ title, items, page, whose }: { title: string; items: PreventionItem[]; page: PreventionPage; whose: string }) {
  if (items.length === 0) return null;
  return (
    <View className="px-5 pt-6">
      <Text accessibilityRole="header" className="text-start font-bold text-[17px] text-ink">{title}</Text>
      {items.map((i) => <Item key={i.ruleId} item={i} page={page} whose={whose} />)}
    </View>
  );
}

/** RM3–RM5: what published guidance says for this person, by age, with its source. */
export default function PreventionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { self } = usePeople();
  const prevention = usePrevention(id);
  const [showDone, setShowDone] = useState(false);
  if (prevention.isPending) return <PushedScreen><Loading /></PushedScreen>;
  if (prevention.isError) return <ErrorState error={prevention.error} onRetry={() => prevention.refetch()} />;
  const page = prevention.data;
  const mine = self?.id === page.person.id;
  const whose = mine ? 'your' : `${page.person.name}’s`;
  const of = (...s: PreventionItem['status'][]) => page.items.filter((i) => s.includes(i.status));
  const done = of('done');
  return (
    <PushedScreen>
      <ForPerson who={page.person.id} />
      <Title note={`From published guidance for Qatar, by age. Usra doesn’t decide what ${mine ? 'you need' : `${page.person.name} needs`}: ${mine ? 'your' : whose} doctor does.`}>
        Vaccines and check-ups
      </Title>
      {page.demo && (
        <View className="mx-5 mt-4 bg-wait px-4 py-3" style={{ borderRadius: 16 }}>
          <Text className="text-start font-bold text-[15px] text-wait-ink">Demo: not yet reviewed by a clinician</Text>
          <Text className="mt-0.5 text-start font-normal text-[13.5px] leading-[19px] text-wait-ink">
            Copied from the Ministry of Public Health and PHCC pages, and covers part of the schedule. Real families get guidance only after a clinician signs it off.
          </Text>
        </View>
      )}
      {page.items.length === 0 && (
        <Text className="px-5 pt-6 text-start font-normal text-[15px] leading-[22px] text-ink-2">
          Usra needs a date of birth and country to match published guidance. Nothing is shown until then.
        </Text>
      )}
      <Group title="Due" items={of('due', 'soon')} page={page} whose={whose} />
      <Group title="Not on the record yet" items={of('no_record')} page={page} whose={whose} />
      <Group title="Coming up" items={of('later', 'upcoming')} page={page} whose={whose} />
      {done.length > 0 && (
        <View className="px-5 pt-6">
          <PressableFeedback onPress={() => setShowDone(!showDone)} accessibilityRole="button" accessibilityState={{ expanded: showDone }} className="min-h-11 flex-row items-center justify-between">
            <Text accessibilityRole="header" className="text-start font-bold text-[17px] text-ink">Done · {done.length}</Text>
            <Text className="font-semibold text-sm text-wine">{showDone ? 'Hide' : 'Show'}</Text>
          </PressableFeedback>
          {showDone && done.map((i) => <Item key={i.ruleId} item={i} page={page} whose={whose} />)}
        </View>
      )}
      <Text className="px-5 pt-6 text-start font-normal text-[13px] leading-[18px] text-ink-3">
        Something missing? Add it from a vaccination card or clinic letter in Inbox, or with “It’s done: add the date”.
      </Text>
    </PushedScreen>
  );
}
