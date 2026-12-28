import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';

import { api } from '@/api/client';
import type { Facet, RecordItem, RecordSince, RecordsPage, RecordView } from '@/api/types';
import { Icon } from '@/components/icons';
import { ActionButton, PushedScreen, Title } from '@/components/screen';
import { ErrorState, InlineError, Loading } from '@/components/states';
import { Tag } from '@/components/status';
import { TextField } from '@/components/text-field';
import { useToday } from '@/state/people';
import { colors } from '@/theme/colors';

const viewNames: Record<RecordView, string> = {
  all: 'Everything', results: 'Results', vaccinations: 'Vaccination card', visits: 'Visits', medicines: 'Medicines',
};
const sinceNames: Record<RecordSince, string> = { all: 'All time', '1y': 'Last year', '3m': 'Last 3 months' };

const longDate = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function Chip({ label, selected, onPress, count }: { label: string; selected: boolean; onPress: () => void; count?: number }) {
  return (
    <PressableFeedback
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
      className={`min-h-10 flex-row items-center justify-center gap-1.5 rounded-full px-4 ${selected ? 'bg-ink' : 'bg-soft'}`}
    >
      <Text className={`font-semibold text-[14.5px] ${selected ? 'text-white' : 'text-ink'}`}>{label}</Text>
      {count !== undefined && <Text className={`font-normal text-[13px] ${selected ? 'text-white opacity-80' : 'text-ink-3'}`}>{count}</Text>}
    </PressableFeedback>
  );
}

function ChipRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="radiogroup" accessibilityLabel={label}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 20 }}>
      {children}
    </ScrollView>
  );
}

/** One entry. Opens its document; anything typed in by hand can be taken out. */
function Entry({ item, personId, last }: { item: RecordItem; personId: string; last: boolean }) {
  const router = useRouter();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const remove = useMutation({
    mutationFn: () => api(`/people/${personId}/records/${item.id}`, { method: 'DELETE' }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['person', personId] }),
  });
  const sub = [item.date ? longDate(item.date) : null, item.place].filter(Boolean).join(' · ');
  return (
    <View className={`py-3 ${last ? '' : 'border-b border-rule'}`}>
      <PressableFeedback
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityHint={open ? 'Hides the details' : 'Shows the details'}
        className="min-h-11 flex-row items-center gap-3"
      >
        <View className="flex-1">
          <Text className="text-start font-semibold text-[12.5px] text-ink-3">
            {[item.resultType?.name ?? item.kindName, item.field?.name].filter(Boolean).join(' · ')}
          </Text>
          <Text className="text-start font-bold text-base leading-[21px] text-ink">{item.label}</Text>
          {sub !== '' && <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{sub}</Text>}
          {(item.upcoming || item.edited) && (
            <View className="mt-1 flex-row gap-1.5">
              {item.upcoming && <Tag tone="soft" text="Coming up" />}
              {item.edited && <Tag tone="soft" text="Corrected by you" />}
            </View>
          )}
        </View>
        <Icon name="chevron" color={colors.ink3} size={18} />
      </PressableFeedback>
      {open && (
        <View className="gap-2 pb-1 pt-2">
          {item.details && <Text selectable className="text-start font-normal text-[15px] leading-[21px] text-ink">{item.details}</Text>}
          <Text className="text-start font-normal text-sm text-ink-2">{item.sourceLabel}</Text>
          {item.source && (
            <PressableFeedback onPress={() => router.push(`/document/${item.source!.documentId}`)} accessibilityRole="link" className="min-h-11 flex-row items-center gap-2 self-start">
              <Icon name="doc" color={colors.wine} size={18} />
              <Text className="font-bold text-[15px] text-wine">Open “{item.source.title}”</Text>
            </PressableFeedback>
          )}
          {item.canRemove && (confirm ? (
            <View className="gap-2.5 bg-soft p-3.5" style={{ borderRadius: 14 }}>
              <Text className="text-start font-semibold text-[15px] text-ink">Take this out of the record?{item.source ? ' The document stays.' : ''}</Text>
              <View className="flex-row gap-2.5">
                <ActionButton label={remove.isPending ? 'Removing…' : 'Take it out'} onPress={() => remove.mutate()} />
                <ActionButton quiet label="Keep it" onPress={() => setConfirm(false)} />
              </View>
              <InlineError error={remove.error} />
            </View>
          ) : (
            <PressableFeedback onPress={() => setConfirm(true)} accessibilityRole="button" className="min-h-11 justify-center self-start">
              <Text className="font-bold text-[15px] text-wine">Take out of the record</Text>
            </PressableFeedback>
          ))}
        </View>
      )}
    </View>
  );
}

const addKinds: Partial<Record<RecordView, { kind: string; button: string; what: string }>> = {
  vaccinations: { kind: 'immunisation_record', button: 'Add a vaccination', what: 'Vaccine and dose' },
  results: { kind: 'test_result', button: 'Add a past result', what: 'Test name' },
  visits: { kind: 'visit', button: 'Add a past visit', what: 'What it was for' },
};
const resultChoices = [
  ['blood_test', 'Blood test'], ['imaging', 'Scan or X-ray'], ['urine_stool_test', 'Urine or stool'], ['heart_test', 'Heart'],
  ['eye_test', 'Eyes'], ['hearing_test', 'Hearing'], ['tissue_test', 'Biopsy or smear'], ['other', 'Other'],
] as const;

/** HR5: copy in a vaccination (or a past visit or result) from a paper card. */
function AddForm({ personId, view, onDone }: { personId: string; view: RecordView; onDone: () => void }) {
  const client = useQueryClient();
  const today = useToday();
  const spec = addKinds[view]!;
  const [label, setLabel] = useState('');
  const [date, setDate] = useState('');
  const [place, setPlace] = useState('');
  const [resultType, setResultType] = useState('blood_test');
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) && date <= today;
  const save = useMutation({
    mutationFn: () => api(`/people/${personId}/records`, {
      body: { kind: spec.kind, label: label.trim(), date, ...(place.trim() ? { place: place.trim() } : {}), ...(view === 'results' ? { resultType } : {}) },
    }),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ['person', personId] }); onDone(); },
  });
  return (
    <View className="mx-5 mt-4 gap-3 bg-soft p-4" style={{ borderRadius: 18 }}>
      <Text accessibilityRole="header" className="text-start font-bold text-[17px] text-ink">{spec.button}</Text>
      <TextField label={spec.what} value={label} onChangeText={setLabel} maxLength={200} />
      <TextField label="Date (YYYY-MM-DD)" value={date} onChangeText={setDate} maxLength={10} autoCapitalize="none" placeholder="2024-03-14" />
      {date.length === 10 && !validDate && <InlineError error="Write a past date like 2024-03-14." />}
      <TextField label="Where (optional)" value={place} onChangeText={setPlace} maxLength={300} />
      {view === 'results' && (
        <View className="flex-row flex-wrap gap-2" accessibilityRole="radiogroup" accessibilityLabel="Type of test">
          {resultChoices.map(([code, name]) => <Chip key={code} label={name} selected={resultType === code} onPress={() => setResultType(code)} />)}
        </View>
      )}
      <View className="flex-row gap-2.5">
        <ActionButton label={save.isPending ? 'Saving…' : 'Save'} onPress={() => label.trim() && validDate && !save.isPending && save.mutate()} />
        <ActionButton quiet label="Cancel" onPress={onDone} />
      </View>
      <InlineError error={save.error} />
    </View>
  );
}

function Facets({ title, facets, selected, onSelect }: { title: string; facets: Facet[]; selected: string | null; onSelect: (code: string | null) => void }) {
  if (facets.length < 2 && !selected) return null;
  return (
    <View className="pt-3">
      <ChipRow label={title}>
        <Chip label={title} selected={!selected} onPress={() => onSelect(null)} />
        {facets.map((f) => <Chip key={f.code} label={f.name} count={f.count} selected={selected === f.code} onPress={() => onSelect(selected === f.code ? null : f.code)} />)}
      </ChipRow>
    </View>
  );
}

export default function RecordsScreen() {
  const params = useLocalSearchParams<{ id: string; view?: RecordView }>();
  const [view, setView] = useState<RecordView>(params.view && params.view in viewNames ? params.view : 'all');
  const [since, setSince] = useState<RecordSince>('all');
  const [field, setField] = useState<string | null>(null);
  const [type, setType] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const query = new URLSearchParams({ view, since, ...(field ? { field } : {}), ...(type ? { type } : {}) }).toString();
  const page = useQuery({
    queryKey: ['person', params.id, 'records', query],
    queryFn: () => api<RecordsPage>(`/people/${params.id}/records?${query}`),
    placeholderData: keepPreviousData,
  });
  if (page.isPending) return <PushedScreen><Loading /></PushedScreen>;
  if (page.isError) return <ErrorState error={page.error} onRetry={() => page.refetch()} />;
  const data = page.data;
  const pick = (v: RecordView) => { setView(v); setField(null); setType(null); setAdding(false); };

  // Group by year so a long history stays easy to scan.
  const groups: { year: string; items: RecordItem[] }[] = [];
  for (const item of data.items) {
    const year = item.date?.slice(0, 4) ?? 'No date';
    if (groups.at(-1)?.year !== year) groups.push({ year, items: [] });
    groups.at(-1)!.items.push(item);
  }
  const empty = view === 'vaccinations' ? `No vaccinations recorded for ${data.person.name} yet. Add them from the paper card, or add a photo of it in the Inbox.`
    : since !== 'all' || field || type ? 'Nothing matches these filters.' : 'Nothing here yet. Documents you file add to it.';

  return (
    <PushedScreen>
      <Title note={`${data.person.name}’s record`}>{viewNames[view]}</Title>

      <View className="gap-2.5 pt-4">
        <ChipRow label="Part of the record">
          {(Object.keys(viewNames) as RecordView[]).map((v) => <Chip key={v} label={v === 'vaccinations' ? 'Vaccinations' : viewNames[v]} selected={view === v} onPress={() => pick(v)} />)}
        </ChipRow>
        <ChipRow label="Time">
          {(Object.keys(sinceNames) as RecordSince[]).map((s) => <Chip key={s} label={sinceNames[s]} selected={since === s} onPress={() => setSince(s)} />)}
        </ChipRow>
      </View>
      {/* HR6 by field, HR7 results by type */}
      <Facets title="All fields" facets={data.fields} selected={field} onSelect={(f) => { setField(f); setType(null); }} />
      {view === 'results' && <Facets title="All tests" facets={data.resultTypes} selected={type} onSelect={setType} />}

      {data.canAdd && addKinds[view] && !adding && (
        <PressableFeedback onPress={() => setAdding(true)} accessibilityRole="button" className="mx-5 mt-4 min-h-12 flex-row items-center gap-2">
          <Icon name="plus" color={colors.wine} size={18} strokeWidth={2.2} />
          <Text className="font-bold text-[15px] text-wine">{addKinds[view]!.button}</Text>
        </PressableFeedback>
      )}
      {adding && <AddForm personId={data.person.id} view={view} onDone={() => setAdding(false)} />}

      <View accessibilityLiveRegion="polite" className="flex-row items-center gap-2 px-5 pt-5">
        <Text className="font-normal text-sm text-ink-2">{data.items.length === 1 ? '1 entry' : `${data.items.length} entries`}</Text>
        {page.isFetching && <ActivityIndicator size="small" color={colors.ink3} />}
      </View>
      {data.items.length === 0 && <Text className="px-5 pt-3 text-start font-normal text-[15px] leading-[22px] text-ink-2">{empty}</Text>}
      {groups.map((g) => (
        <View key={g.year} className="px-5 pt-4">
          <Text accessibilityRole="header" className="text-start font-bold text-[15px] text-ink-2">{g.year}</Text>
          {g.items.map((item, i) => <Entry key={item.id} item={item} personId={data.person.id} last={i === g.items.length - 1} />)}
        </View>
      ))}

      <Text className="px-5 pt-7 text-start font-normal text-sm leading-5 text-ink-2">
        Results are shown as written in the document. Usra doesn’t interpret them: ask the doctor who ordered the test.
      </Text>
    </PushedScreen>
  );
}
