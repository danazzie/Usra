import { useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { InboxSummary } from '@/api/types';
import { Avatar } from '@/components/avatar';
import { Icon } from '@/components/icons';
import { Title } from '@/components/screen';
import { InlineError, Loading } from '@/components/states';
import { Tag } from '@/components/status';
import { useInbox } from '@/state/inbox';
import { dayLabel, dayParts, usePeople, useToday } from '@/state/people';
import { colors } from '@/theme/colors';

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

function DocumentRow({ document, last }: { document: InboxSummary; last: boolean }) {
  const router = useRouter();
  const { name } = usePeople();
  const today = useToday();
  const who = document.personId ? name(document.personId) : null;
  const line = stateLine(document, who);
  const tag = document.state === 'owner' || document.state === 'review' ? 'Needs you' : document.state === 'problem' ? 'Not read' : null;
  return (
    <PressableFeedback
      onPress={() => router.push(`/document/${document.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`${document.title}. ${line}. Added ${dayLabel(document.addedOn, today)}`}
      className={`flex-row items-center gap-3 py-3.5 ${last ? '' : 'border-b border-rule'}`}
    >
      {document.personId ? (
        <Avatar who={document.personId} size={44} />
      ) : (
        <View className="size-11 items-center justify-center bg-soft" style={{ borderRadius: 14 }}>
          {document.state === 'reading' ? <ActivityIndicator color={colors.wine} /> : <Icon name="doc" color={colors.wine} />}
        </View>
      )}
      <View className="flex-1">
        <Text numberOfLines={2} className="text-start font-bold text-base leading-[21px] text-ink">{document.title}</Text>
        <Text numberOfLines={2} className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{line}</Text>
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

function Section({ title, items }: { title: string; items: InboxSummary[] }) {
  if (items.length === 0) return null;
  return (
    <View className="px-5 pt-8">
      <Text accessibilityRole="header" className="mb-1 text-start font-bold text-[17px] text-ink">{title}</Text>
      {items.map((d, index) => <DocumentRow key={d.id} document={d} last={index === items.length - 1} />)}
    </View>
  );
}

/** IN1–IN7: everything added, what Usra is reading, and what needs the person. */
export default function InboxScreen() {
  const router = useRouter();
  const { top } = useSafeAreaInsets();
  const inbox = useInbox();
  const items = inbox.data ?? [];
  const needsYou = items.filter((d) => d.state !== 'filed');
  const filed = items.filter((d) => d.state === 'filed');

  return (
    <ScrollView
      className="flex-1 bg-white"
      contentContainerStyle={{ paddingTop: top + 14, paddingBottom: 28 }}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={inbox.isRefetching} onRefresh={() => void inbox.refetch()} />}
    >
      <Title note="Add a letter, card or screenshot. Usra reads it and asks you before anything is saved.">Inbox</Title>
      <View className="px-5 pt-5">
        <PressableFeedback
          onPress={() => router.push('/add')}
          accessibilityRole="button"
          className="min-h-[52px] flex-row items-center justify-center gap-2 rounded-full bg-wine"
        >
          <Icon name="plus" color={colors.white} size={20} strokeWidth={2.2} />
          <Text className="font-bold text-base text-white">Add a document</Text>
        </PressableFeedback>
      </View>

      {inbox.isPending ? <Loading /> : inbox.isError ? <View className="px-5 pt-4"><InlineError error={inbox.error} /></View> : (
        <>
          <Section title="Waiting for you" items={needsYou} />
          <Section title="Filed" items={filed} />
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
