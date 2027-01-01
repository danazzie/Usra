import { useMutation, useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import { api } from '@/api/client';
import type { PersonRecord } from '@/api/types';
import { AllergiesCard } from '@/components/allergies';
import { Avatar } from '@/components/avatar';
import { ConditionsCard } from '@/components/conditions';
import { DecisionList } from '@/components/decision-list';
import { Handled } from '@/components/handled';
import { Icon } from '@/components/icons';
import { Medicines } from '@/components/medicines';
import { RecordRow } from '@/components/record-row';
import { PushedScreen } from '@/components/screen';
import { ErrorState, InlineError, Loading } from '@/components/states';
import { useDecisions } from '@/data/decisions';
import { needsAttention, usePrevention } from '@/data/prevention';
import { clock, dayLabel, usePeople, useToday } from '@/state/people';
import { colors } from '@/theme/colors';
import { section } from '@/theme/web';

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <View className="px-5 pt-8">
      <View className="mb-1 flex-row items-center justify-between">
        <Text accessibilityRole="header" {...section} className="text-start font-bold text-[17px] text-ink">{title}</Text>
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
        <ConditionsCard record={record} />
      </View>

      {decisions.length > 0 && (
        <View className="pt-8">
          <Text accessibilityRole="header" {...section} className="px-5 text-start font-bold text-[17px] text-ink">Needs your OK</Text>
          <View className="-mt-2"><DecisionList showChannel decisions={decisions} onReview={(href) => router.push(href)} /></View>
        </View>
      )}

      <Handled personId={person.id} />

      <Section
        title="Coming up"
        action={record.canEdit ? (
          <PressableFeedback onPress={() => router.push({ pathname: '/event/new', params: { person: person.id } })} accessibilityRole="button" accessibilityLabel="Add to the calendar" className="min-h-11 flex-row items-center gap-1">
            <Icon name="plus" color={colors.wine} size={16} strokeWidth={2.2} />
            <Text className="font-semibold text-[15px] text-wine">Add</Text>
          </PressableFeedback>
        ) : undefined}
      >
        {record.upcoming.length > 0
          ? record.upcoming.slice(0, 6).map((u, index, all) => (
              <RecordRow key={u.id} title={u.title} note={`${dayLabel(u.date, today)}${u.time ? `, ${clock(u.time)}` : ''}`} detail={u.place ?? undefined} href={`/event/${u.eventId}`} last={index === all.length - 1} />
            ))
          : <Text className="py-2 text-start font-normal text-[15px] text-ink-2">Nothing planned in the next two weeks.</Text>}
      </Section>

      {(record.supplies.length > 0 || record.medicines.length > 0 || record.counts.medicines > 0 || record.canEdit) && (
        <Section
          title="Medicines and supplies"
          action={record.counts.medicines > 0 ? (
            <PressableFeedback onPress={() => router.push({ pathname: '/person/[id]/records', params: { id: person.id, view: 'medicines' } })} accessibilityRole="button" className="min-h-11 justify-center">
              <Text className="font-semibold text-[15px] text-wine">In the record</Text>
            </PressableFeedback>
          ) : undefined}
        >
          <Medicines record={record} />
        </Section>
      )}

      {/* HR5-HR8: the record, opened by part. Each part has its own filters. */}
      <Section title="Health record">
        <RecordRow title="Vaccines and check-ups" note={preventionNote} href={{ pathname: '/person/[id]/prevention', params: { id: person.id } }} />
        {([
          ['vaccinations', 'Vaccination card', (n: number) => (n === 0 ? 'Nothing recorded yet' : `${n} vaccination${n === 1 ? '' : 's'}`)],
          ['visits', 'Appointments and visits', (n: number) => (n === 0 ? 'None yet' : `${n} in the record`)],
          ['results', 'Results', (n: number) => (n === 0 ? 'No results yet' : `${n} result${n === 1 ? '' : 's'}, by type`)],
          ['medicines', 'Medicines', (n: number) => (n === 0 ? 'None from documents yet' : `${n} in the record`)],
          ['other', 'Other', (n: number) => (n === 0 ? 'Nothing yet' : `${n}: instructions, insurance, contacts`)],
          ['all', 'Everything', (n: number) => `${n} in all, by field and date`],
        ] as const).map(([view, title, note], index, all) => (
          <RecordRow key={view} kind={view === 'all' ? undefined : view} title={title} note={note(record.counts[view])} href={{ pathname: '/person/[id]/records', params: { id: person.id, view } }} last={index === all.length - 1} />
        ))}
      </Section>

      <Section title="Documents">
        {record.documents === null ? (
          <Text className="py-2 text-start font-normal text-[15px] text-ink-2">{person.name} doesn’t share documents with you.</Text>
        ) : (
          <>
            {record.documents.length === 0 && <Text className="py-2 text-start font-normal text-[15px] text-ink-2">No documents yet.</Text>}
            {record.documents.slice(0, 5).map((d) => <RecordRow key={d.id} kind={d.group ?? 'other'} title={d.title} note={`${d.groupLabel ? `${d.groupLabel} · ` : ''}${dayLabel(d.date, today)}`} href={`/document/${d.id}`} />)}
            <PressableFeedback onPress={() => router.push({ pathname: '/add', params: { person: person.id } })} accessibilityRole="button" className="min-h-12 flex-row items-center gap-2">
              <Icon name="plus" color={colors.wine} size={18} strokeWidth={2.2} />
              <Text className="font-bold text-[15px] text-wine">Add a document</Text>
            </PressableFeedback>
          </>
        )}
        {record.canEdit && person.canOpen && <RecordRow title="Fill in a form" note="A school or clinic form, filled from the record" href={{ pathname: '/person/[id]/forms', params: { id: person.id } }} last />}
      </Section>

      {record.coverage && (
        <Section title="Insurance card">
          <InsuranceCard personId={person.id} name={person.name} coverage={record.coverage} />
          {record.canRequest && <View className="pt-2"><RecordRow title="Ask the insurer first" note="Some treatments need approval before the visit" href={{ pathname: '/person/[id]/approval', params: { id: person.id } }} last /></View>}
        </Section>
      )}

      <Section title={record.access.title}>
        {record.access.points.map((point) => (
          <View key={point} className="flex-row gap-2.5 py-1.5">
            <View className="pt-0.5"><Icon name="lock" color={colors.ink2} size={17} /></View>
            <Text className="flex-1 text-start font-normal text-[15px] leading-[21px] text-ink">{point}</Text>
          </View>
        ))}
        {(person.relation === 'self' || person.relation === 'managed') && (
          <View className="pt-2">
            <RecordRow title="Share with a doctor" note="A one-page summary or chosen documents, by QR code or link" href={{ pathname: '/person/[id]/share', params: { id: person.id } }} />
            <RecordRow title="Change who sees it" note="Choose who sees or helps with what, or take it back" href={{ pathname: '/person/[id]/access', params: { id: person.id } }} />
            {person.relation === 'self' && <RecordRow title="Simple page" note="Answer Usra in large letters, without the app" href={{ pathname: '/person/[id]/simple', params: { id: person.id } }} />}
            <RecordRow title="Activity" note="Who opened the record, and what was shared" href={{ pathname: '/person/[id]/activity', params: { id: person.id } }} last />
          </View>
        )}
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
