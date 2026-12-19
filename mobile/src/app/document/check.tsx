import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { DocumentPaper } from '@/components/document-paper';
import { OwnerChips } from '@/components/owner-chips';
import { ActionButton, Facts, PushedScreen, Title } from '@/components/screen';
import { people, personIds, type PersonId } from '@/data/demo';
import { samples, type Sample, type SampleId } from '@/data/documents';
import { useDemo } from '@/state/demo-state';
import { colors } from '@/theme/colors';

/** Long enough to see that Usra is reading. The real agent will set its own pace. */
const READING_MS = 1600;

function CheckSample({ id, sample }: { id: SampleId; sample: Sample }) {
  const router = useRouter();
  const { documents, addDocument } = useDemo();
  const [reading, setReading] = useState(true);
  const [owner, setOwner] = useState<PersonId>(sample.owner);
  const alreadyAdded = documents.find((d) => d.sample === id);

  useEffect(() => {
    const timer = setTimeout(() => setReading(false), READING_MS);
    return () => clearTimeout(timer);
  }, []);

  const save = (onCalendar: boolean) => {
    const { title, source, art, found, paper } = sample;
    addDocument({ title, source, art, found, paper, owner, sample: id, onCalendar });
    router.dismissAll();
    router.navigate('/inbox');
  };

  if (reading) {
    return (
      <PushedScreen>
        <Title>Reading it now</Title>
        <View className="gap-5 px-5 pt-5">
          <DocumentPaper paper={{ ...sample.paper, lines: sample.paper.lines.map(({ text }) => ({ text })) }} />
          <View accessibilityLiveRegion="polite" className="flex-row items-center gap-2.5">
            <ActivityIndicator color={colors.wine} />
            <Text className="font-normal text-[15px] text-ink-2">Looking for names, dates and places</Text>
          </View>
        </View>
      </PushedScreen>
    );
  }

  if (alreadyAdded) {
    return (
      <PushedScreen footer={<ActionButton label="Open it" onPress={() => router.replace(`/document/${alreadyAdded.id}`)} />}>
        <Title note={`"${sample.title}" is in your Inbox. Nothing was added twice.`}>You already have this one</Title>
      </PushedScreen>
    );
  }

  return (
    <PushedScreen
      footer={
        sample.calendarButton ? (
          <>
            <ActionButton label={sample.calendarButton} onPress={() => save(true)} />
            <ActionButton quiet label="Just file it" onPress={() => save(false)} />
          </>
        ) : (
          <ActionButton label={`File it to ${people[owner].name}`} onPress={() => save(false)} />
        )
      }
    >
      <Title note="Check it against the document. Nothing is saved until you say so.">Did I read this right?</Title>
      <View className="gap-5 px-5 pt-5">
        <DocumentPaper paper={sample.paper} />
        <Facts rows={sample.facts} />
        <Text className="text-start font-normal text-[15px] leading-[22px] text-ink">{sample.result}</Text>
        <View className="gap-2.5">
          <Text accessibilityRole="header" className="text-start font-bold text-[17px] text-ink">Who is it for?</Text>
          <OwnerChips value={owner} onChange={(next) => next !== 'family' && setOwner(next)} options={personIds} />
        </View>
      </View>
    </PushedScreen>
  );
}

export default function CheckScreen() {
  const { sample } = useLocalSearchParams<{ sample?: string }>();
  if (sample !== 'eyesight' && sample !== 'pharmacy') return <Redirect href="/add" />;
  return <CheckSample key={sample} id={sample} sample={samples[sample]} />;
}
