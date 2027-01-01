import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { api } from '@/api/client';
import type { InboxSummary, RecordGroup } from '@/api/types';
import { Avatar } from '@/components/avatar';
import { Chip, ChipRow } from '@/components/filter-chip';
import { Icon } from '@/components/icons';
import { KindLabel, recordGroups, recordKinds } from '@/components/record-kind';
import { Title } from '@/components/screen';
import { InlineError, Loading } from '@/components/states';
import { Tag } from '@/components/status';
import { useInbox } from '@/state/inbox';
import { dayLabel, dayParts, usePeople, useToday } from '@/state/people';
import { colors } from '@/theme/colors';
import { inputAlign } from '@/theme/direction';
import { section } from '@/theme/web';

/** What the row says under the title, in the person's words. */
function stateLine(d: InboxSummary, name: string | null) {
  switch (d.state) {
    case 'reading': return 'Usra is reading it…';
    case 'problem': return d.note ?? 'Usra couldn’t read this one.';
    case 'owner': return 'Who is this for?';
    case 'review': return `${name ? `${name} · ` : ''}Check what Usra found`;
    default: return `${name ?? 'Filed'}${d.documentDate ? ` · ${dayParts(d.documentDate).date} ${dayParts(d.documentDate).monthShort} ${d.documentDate.slice(0, 4)}` : ''}`;
  }
}

type Found = InboxSummary & { snippet?: string | null };

function DocumentRow({ document, last, waiting }: { document: Found; last: boolean; /** Under a heading that already says so. */ waiting?: boolean }) {
  const router = useRouter();
  const { name } = usePeople();
  const today = useToday();
  const who = document.personId ? name(document.personId) : null;
  const line = stateLine(document, who);
  const tag = !waiting && (document.state === 'owner' || document.state === 'review') ? 'Needs you' : document.state === 'problem' ? 'Not read' : null;
  return (
    <PressableFeedback
      onPress={() => router.push(`/document/${document.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`${document.groupLabel ? `${document.groupLabel}. ` : ''}${document.title}. ${line}. Added ${dayLabel(document.addedOn, today)}`}
      className={`flex-row items-center gap-3 py-3.5 ${last ? '' : 'border-b border-rule'}`}
    >
      {document.personId ? (
        <Avatar who={document.personId} size={44} />
      ) : (
        <View className="size-11 items-center justify-center bg-soft" style={{ borderRadius: 14 }}>
          {document.state === 'reading' ? <ActivityIndicator color={colors.wine} /> : <Icon name={document.channel === 'voice' ? 'mic' : 'doc'} color={colors.wine} />}
        </View>
      )}
      <View className="flex-1">
        {document.group && <View className="mb-1"><KindLabel group={document.group} text={document.groupLabel ?? recordKinds[document.group].name} /></View>}
        <Text numberOfLines={2} className="text-start font-bold text-base leading-[21px] text-ink">{document.title}</Text>
        <Text numberOfLines={2} className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{line}</Text>
        {document.snippet && <Text numberOfLines={2} className="mt-0.5 text-start font-normal text-[13.5px] italic leading-[19px] text-ink-2">“{document.snippet}”</Text>}
        {(tag || document.recommended > 0) && (
          <View className="mt-1.5 flex-row flex-wrap gap-1.5">
            {tag && <Tag tone={document.state === 'problem' ? 'wait' : 'need'} text={tag} />}
            {document.recommended > 0 && document.state === 'filed' && <Tag tone="wait" text="Recommends a check-up" />}
          </View>
        )}
      </View>
      <Icon name="chevron" color={colors.ink3} size={18} />
    </PressableFeedback>
  );
}

function Section({ title, items, waiting }: { title: string; items: Found[]; waiting?: boolean }) {
  if (items.length === 0) return null;
  return (
    <View className="px-5 pt-8">
      <Text accessibilityRole="header" {...section} className="mb-1 text-start font-bold text-[17px] text-ink">{title}</Text>
      {items.map((d, index) => <DocumentRow key={d.id} document={d} waiting={waiting} last={index === items.length - 1} />)}
    </View>
  );
}

/** Filed documents, all together or one kind at a time. */
function Filed({ items }: { items: Found[] }) {
  const [chosen, setChosen] = useState<RecordGroup | null>(null);
  const of = (g: RecordGroup) => items.filter((d) => (d.group ?? 'other') === g);
  const groups = recordGroups.filter((g) => of(g).length > 0);
  // The last one of a kind may have gone since it was chosen.
  const group = chosen && groups.includes(chosen) ? chosen : null;
  return (
    <>
      {groups.length > 1 && (
        <View className="pt-8">
          <ChipRow label="Kind of document">
            <Chip label="All" count={items.length} selected={!group} onPress={() => setChosen(null)} />
            {groups.map((g) => <Chip key={g} label={recordKinds[g].name} icon={recordKinds[g].icon} count={of(g).length} selected={group === g} onPress={() => setChosen(g)} />)}
          </ChipRow>
        </View>
      )}
      <Section title={group ? `Filed: ${recordKinds[group].name.toLowerCase()}` : 'Filed'} items={group ? of(group) : items} />
    </>
  );
}

/** IN9: looks in titles and in the words inside, as you type. */
function useSearch(text: string) {
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);
  const found = useQuery({
    queryKey: ['inbox', 'search', q],
    queryFn: () => api<{ items: Found[] }>(`/inbox/search?q=${encodeURIComponent(q)}`).then((r) => r.items),
    enabled: q.length >= 2,
    placeholderData: keepPreviousData,
  });
  return { active: text.trim().length >= 2, q, found };
}

/** IN1–IN7: everything added, what Usra is reading, and what needs the person. */
export default function InboxScreen() {
  const router = useRouter();
  const { top } = useSafeAreaInsets();
  const inbox = useInbox();
  const [text, setText] = useState('');
  const search = useSearch(text);
  const items = inbox.data ?? [];
  const needsYou = items.filter((d) => d.state !== 'filed');
  const filed = items.filter((d) => d.state === 'filed');

  return (
    <ScrollView
      className="flex-1 bg-white"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingTop: top + 14, paddingBottom: 28 }}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={inbox.isRefetching} onRefresh={() => void inbox.refetch()} />}
    >
      <Title note="Add a letter, card or screenshot. Usra reads it and asks you before anything is saved.">Inbox</Title>
      <View className="flex-row gap-2.5 px-5 pt-5">
        <PressableFeedback
          onPress={() => router.push('/add')}
          accessibilityRole="button"
          className="min-h-[52px] flex-1 flex-row items-center justify-center gap-2 rounded-full bg-wine"
        >
          <Icon name="plus" color={colors.white} size={20} strokeWidth={2.2} />
          <Text className="font-bold text-base text-white">Add a document</Text>
        </PressableFeedback>
        <PressableFeedback
          onPress={() => router.push('/voice')}
          accessibilityRole="button"
          accessibilityLabel="Add a voice note"
          className="size-[52px] items-center justify-center rounded-full bg-blush"
        >
          <Icon name="mic" color={colors.wine} />
        </PressableFeedback>
      </View>
      <View className="mx-5 mt-3 justify-center">
        <TextInput
          style={[inputAlign, { minHeight: 48, borderRadius: 24, backgroundColor: '#F7F2EF', paddingStart: 46, paddingEnd: 48, fontSize: 16, color: colors.ink, fontFamily: 'InstrumentSans_400Regular' }]}
          value={text}
          onChangeText={setText}
          placeholder="Search your documents"
          placeholderTextColor={colors.ink2}
          accessibilityLabel="Search your documents"
          autoCorrect={false}
          returnKeyType="search"
          maxLength={100}
        />
        <View pointerEvents="none" className="absolute start-4"><Icon name="search" color={colors.ink2} size={19} /></View>
        {text !== '' && (
          <PressableFeedback onPress={() => setText('')} accessibilityRole="button" accessibilityLabel="Clear the search" className="absolute end-0 size-12 items-center justify-center">
            <Icon name="close" color={colors.ink2} size={18} />
          </PressableFeedback>
        )}
      </View>

      {search.active ? (
        search.found.isError ? <View className="px-5 pt-4"><InlineError error={search.found.error} /></View>
          : !search.found.data ? <Loading />
          : search.found.data.length > 0 ? <Section title={search.found.data.length === 1 ? '1 document' : `${search.found.data.length} documents`} items={search.found.data} />
          : <Text accessibilityLiveRegion="polite" className="px-5 pt-8 text-start font-normal text-[15px] leading-[22px] text-ink-2">Nothing found for “{search.q}”. Try one word, such as a medicine or a clinic.</Text>
      ) : inbox.isPending ? <Loading /> : inbox.isError ? <View className="px-5 pt-4"><InlineError error={inbox.error} /></View> : (
        <>
          <Section waiting title={`Waiting for you · ${needsYou.length}`} items={needsYou} />
          <Filed items={filed} />
          {items.length === 0 && (
            <Text className="px-5 pt-8 text-start font-normal text-[15px] leading-[22px] text-ink-2">
              Nothing here yet. Add a photo of a letter, a prescription or an appointment card, or try one of the samples.
            </Text>
          )}
        </>
      )}
    </ScrollView>
  );
}
