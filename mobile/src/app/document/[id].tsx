import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { DocumentPaper } from '@/components/document-paper';
import { OwnerChips } from '@/components/owner-chips';
import { ActionButton, Facts, PushedScreen, Title } from '@/components/screen';
import { personIds } from '@/data/demo';
import { samples } from '@/data/documents';
import { useDemo } from '@/state/demo-state';
import { colors } from '@/theme/colors';

const EYESIGHT_DAY = 3;

export default function DocumentScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { documents, fileDocument, removeDocument, approvals, setDay, setFilter } = useDemo();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const document = documents.find((d) => d.id === id);

  if (!document) {
    return (
      <PushedScreen>
        <Title note="It may have been removed.">This document isn&apos;t here</Title>
      </PushedScreen>
    );
  }

  const openWednesday = () => {
    setDay(EYESIGHT_DAY);
    setFilter('all');
    router.push('/week');
  };
  const remove = () => {
    router.back();
    removeDocument(document.id);
  };

  const next =
    document.id === 'visit-summary'
      ? approvals.dentalBooked
        ? <ActionButton label="See the booking" onPress={() => router.push('/booking/done')} />
        : <ActionButton label="See 3 dentists" onPress={() => router.push('/booking')} />
      : document.onCalendar
        ? <ActionButton label="See Wednesday" onPress={openWednesday} />
        : undefined;

  return (
    <PushedScreen footer={next}>
      <Title note={`${document.source} · ${document.when}`}>{document.title}</Title>
      <View className="gap-5 px-5 pt-5">
        {document.paper && <DocumentPaper paper={document.paper} />}
        {document.imageUri && (
          <Image
            source={{ uri: document.imageUri }}
            accessibilityLabel={document.title}
            contentFit="contain"
            style={{ width: '100%', height: 360, borderRadius: 14, backgroundColor: colors.artBackground }}
          />
        )}
        {document.sample && <Facts rows={samples[document.sample].facts} />}
        <View className="gap-2.5">
          <Text accessibilityRole="header" className="text-start font-bold text-[17px] text-ink">
            {document.owner ? 'Filed to' : 'Who is it for?'}
          </Text>
          <OwnerChips
            value={document.owner}
            onChange={(owner) => fileDocument(document.id, owner)}
            options={document.onCalendar ? personIds : undefined}
          />
        </View>
        {document.addedByUser && (confirmRemove ? (
          <View accessibilityLiveRegion="polite" className="gap-3 bg-soft p-4" style={{ borderRadius: 18 }}>
            <Text className="text-start font-semibold text-[15px] leading-[21px] text-ink">
              {document.onCalendar ? "Remove this document and its appointment? You can't undo this." : "Remove this document? You can't undo this."}
            </Text>
            <View className="flex-row gap-2.5">
              <ActionButton label="Remove" onPress={remove} />
              <ActionButton quiet label="Keep it" onPress={() => setConfirmRemove(false)} />
            </View>
          </View>
        ) : (
          <PressableFeedback onPress={() => setConfirmRemove(true)} accessibilityRole="button" className="min-h-11 justify-center self-start">
            <Text className="font-bold text-[15px] text-wine">Remove document</Text>
          </PressableFeedback>
        ))}
      </View>
    </PushedScreen>
  );
}
