import { useMutation, useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { PersonRecord } from '@/api/types';
import { AllergiesCard } from '@/components/allergies';
import { Avatar } from '@/components/avatar';
import { DecisionList } from '@/components/decision-list';
import { Icon } from '@/components/icons';
import { RecordRow } from '@/components/record-row';
import { PushedScreen } from '@/components/screen';
import { ErrorState, InlineError, Loading } from '@/components/states';
import { useDecisions } from '@/data/decisions';
import { needsAttention, usePrevention } from '@/data/prevention';
import { clock, dayLabel, usePeople, useToday } from '@/state/people';
import { colors } from '@/theme/colors';

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <View className="px-5 pt-8">
      <View className="mb-1 flex-row items-center justify-between">
        <Text accessibilityRole="header" className="text-start font-bold text-[17px] text-ink">{title}</Text>
        {action}
      </View>
      {children}
    </View>
  );
}

/** IC1: the card number stays hidden until you ask to see it. */
function InsuranceCard({ personId, name, coverage }: { personId: string; name: string; coverage: NonNullable<PersonRecord['coverage']> }) {
  // The full number is fetched only when asked for, and the server logs each look.
  const reveal = useMutation({ mutationFn: () => api<{ memberNumber: string }>(`/people/${personId}/coverage/number`, { method: 'POST' }) });
  const [hidden, setHidden] = useState(true);
  const shown = !hidden && !!reveal.data;
  const number = reveal.data?.memberNumber ?? '';
  const today = useToday();
  return (
    <View className="mt-2 bg-wine p-[18px]" style={{ borderRadius: 18 }}>
      <Text className="text-start font-bold text-base text-white">{coverage.insurer}</Text>
      {coverage.plan && <Text className="text-start font-normal text-[13px] text-white opacity-80">{coverage.plan}</Text>}
      <Text className="mt-4 text-start font-normal text-sm text-white">{name}</Text>
      <View className="flex-row items-center justify-between gap-3">
        <Text accessibilityLabel={shown ? number : `Card number hidden, ends in ${coverage.numberEnd}`} className="shrink text-start font-semibold text-lg text-white">
          {shown ? number : `•••• •••• ${coverage.numberEnd}`}
        </Text>
        <PressableFeedback
          onPress={() => { if (shown) setHidden(true); else { setHidden(false); if (!reveal.data) reveal.mutate(); } }}
          accessibilityRole="button"
          accessibilityLabel={shown ? 'Hide card number' : 'Show card number'}
          className="min-h-11 justify-center rounded-full bg-white px-4"
        >
          <Text className="font-bold text-sm text-wine">{shown ? 'Hide' : reveal.isPending ? '…' : 'Show'}</Text>
        </PressableFeedback>
      </View>
      {coverage.validUntil && <Text className="text-start font-normal text-[13px] text-white opacity-80">Valid until {dayLabel(coverage.validUntil, today)}</Text>}
      <InlineError error={reveal.error} />
    </View>
  );
}

const supplyNote = (s: PersonRecord['supplies'][number], today: string) => {
  const soon = (d: string | null, days: number) => d !== null && d <= new Date(Date.parse(today) + days * 86400_000).toISOString().slice(0, 10);
  if (s.paused) return 'Paused';
  if (soon(s.expiresOn, 30)) return `Expires ${dayLabel(s.expiresOn!, today)}`;
  if (s.runsOutOn && s.runsOutOn < today) return 'May have run out';
  if (s.runsOutOn) return `${soon(s.runsOutOn, 7) ? 'Runs out soon: ' : 'Lasts until '}${dayLabel(s.runsOutOn, today)}`;
  return s.directions ?? 'In use';
};

function PersonRecordScreen({ record }: { record: PersonRecord }) {
  const router = useRouter();
  const today = useToday();
  const { same } = usePeople();
  const { person } = record;
  const decisions = useDecisions().filter((d) => same(d.who, person.id));
  // RM3–RM5: what published guidance says is due.
  const prevention = usePrevention(person.id, person.canOpen);
  const dueCount = (prevention.data?.items ?? []).filter(needsAttention).length;
  const preventionNote = !prevention.data ? 'By age, from published guidance'
    : dueCount > 0 ? `${dueCount} due · by age, from published guidance` : 'Nothing due · by age, from published guidance';

  return (
    <PushedScreen>
      <View className="flex-row items-center gap-3.5 px-5 pb-5 pt-1">
        <Avatar who={person.id} size={64} />
        <View className="flex-1">
          <Text accessibilityRole="header" className="text-start font-display text-[28px] leading-[34px] text-ink">{person.name}</Text>
          <Text className="text-start font-normal text-[15px] text-ink-2">{person.label}</Text>
        </View>
      </View>

      <View className="gap-3 px-5">
        <AllergiesCard record={record} />
        {record.conditions.length > 0 && (
          <View className="bg-soft p-[18px]" style={{ borderRadius: 22 }}>
            <Text accessibilityRole="header" className="text-start font-semibold text-sm text-ink-2">Ongoing conditions</Text>
            {record.conditions.map((c) => (
              <View key={c.id} className="mt-0.5">
                <Text className="text-start font-bold text-xl leading-[26px] text-ink">{c.name}</Text>
                <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{c.source}</Text>
              </View>
            ))}
          </View>
        )}
      </View>

      {decisions.length > 0 && (
        <View className="pt-8">
          <Text accessibilityRole="header" className="px-5 text-start font-bold text-[17px] text-ink">Needs your OK</Text>
          <View className="-mt-2"><DecisionList showChannel decisions={decisions} onReview={(href) => router.push(href)} /></View>
        </View>
      )}

      <Section title="Coming up">
        {record.upcoming.length > 0
          ? record.upcoming.slice(0, 6).map((u, index, all) => (
              <RecordRow key={u.id} title={u.title} note={`${dayLabel(u.date, today)}${u.time ? `, ${clock(u.time)}` : ''}`} detail={u.place ?? undefined} href={`/event/${u.eventId}`} last={index === all.length - 1} />
            ))
          : <Text className="py-2 text-start font-normal text-[15px] text-ink-2">Nothing planned in the next two weeks.</Text>}
      </Section>

      {(record.supplies.length > 0 || record.counts.medicines > 0) && (
        <Section
          title="Medicines and supplies"
          action={record.counts.medicines > 0 ? (
            <PressableFeedback onPress={() => router.push({ pathname: '/person/[id]/records', params: { id: person.id, view: 'medicines' } })} accessibilityRole="button" className="min-h-11 justify-center">
              <Text className="font-semibold text-[15px] text-wine">From documents</Text>
            </PressableFeedback>
          ) : undefined}
        >
          {record.supplies.map((s, index) => (
            <RecordRow key={s.id} title={s.name} note={supplyNote(s, today)} detail={s.directions ?? undefined} last={index === record.supplies.length - 1} />
          ))}
        </Section>
      )}

      {/* HR5-HR8: the record, opened by part. Each part has its own filters. */}
      <Section title="Health record">
        <RecordRow title="Vaccines and check-ups" note={preventionNote} href={{ pathname: '/person/[id]/prevention', params: { id: person.id } }} />
        {([
          ['vaccinations', 'Vaccination card', (n: number) => (n === 0 ? 'Nothing recorded yet' : `${n} vaccination${n === 1 ? '' : 's'}`)],
          ['results', 'Results', (n: number) => (n === 0 ? 'No results yet' : `${n} result${n === 1 ? '' : 's'}, by type`)],
          ['visits', 'Visits and appointments', (n: number) => (n === 0 ? 'None yet' : `${n} in the record`)],
          ['all', 'Everything', (n: number) => `${n} in all, by field and date`],
        ] as const).map(([view, title, note], index, all) => (
          <RecordRow key={view} title={title} note={note(record.counts[view])} href={{ pathname: '/person/[id]/records', params: { id: person.id, view } }} last={index === all.length - 1} />
        ))}
      </Section>

      <Section title="Documents">
        {record.documents === null ? (
          <Text className="py-2 text-start font-normal text-[15px] text-ink-2">{person.name} doesn’t share documents with you.</Text>
        ) : (
          <>
            {record.documents.length === 0 && <Text className="py-2 text-start font-normal text-[15px] text-ink-2">No documents yet.</Text>}
            {record.documents.slice(0, 5).map((d) => <RecordRow key={d.id} title={d.title} note={dayLabel(d.date, today)} href={`/document/${d.id}`} />)}
            <PressableFeedback onPress={() => router.push({ pathname: '/add', params: { person: person.id } })} accessibilityRole="button" className="min-h-12 flex-row items-center gap-2">
              <Icon name="plus" color={colors.wine} size={18} strokeWidth={2.2} />
              <Text className="font-bold text-[15px] text-wine">Add a document</Text>
            </PressableFeedback>
          </>
        )}
      </Section>

      {record.coverage && (
        <Section title="Insurance card">
          <InsuranceCard personId={person.id} name={person.name} coverage={record.coverage} />
        </Section>
      )}

      <Section title={record.access.title}>
        {record.access.points.map((point) => (
          <View key={point} className="flex-row gap-2.5 py-1.5">
            <View className="pt-0.5"><Icon name="lock" color={colors.ink2} size={17} /></View>
            <Text className="flex-1 text-start font-normal text-[15px] leading-[21px] text-ink">{point}</Text>
          </View>
        ))}
      </Section>

      <Text className="px-5 pt-7 text-start font-normal text-sm leading-5 text-ink-2">
        This is your family&apos;s own record, built from what you add. It is not a medical record, and Usra doesn&apos;t interpret results.
      </Text>
    </PushedScreen>
  );
}

/** HR1: one record per person you may open. */
export default function PersonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { get } = usePeople();
  const realId = get(id)?.id ?? id;
  const record = useQuery({ queryKey: ['person', realId], queryFn: () => api<PersonRecord>(`/people/${realId}`) });
  if (record.isPending) return <PushedScreen><Loading /></PushedScreen>;
  if (record.isError) return <ErrorState error={record.error} onRetry={() => record.refetch()} />;
  return <PersonRecordScreen key={realId} record={record.data} />;
}
