import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { portraits } from '@/components/art';
import { Icon } from '@/components/icons';
import { RecordRow } from '@/components/record-row';
import { Title } from '@/components/screen';
import { Tag } from '@/components/status';
import { people, personIds } from '@/data/demo';
import { records, summaryFor } from '@/data/records';
import { useDemo } from '@/state/demo-state';
import { colors, personColors } from '@/theme/colors';

export default function FamilyScreen() {
  const router = useRouter();
  const { top } = useSafeAreaInsets();
  const { approvals, documents } = useDemo();
  const shared = documents.filter((d) => d.owner === 'family');

  return (
    <ScrollView className="flex-1 bg-white" contentContainerStyle={{ paddingTop: top + 14, paddingBottom: 28 }} showsVerticalScrollIndicator={false}>
      <Title note="Each person's health details, appointments and documents.">Family</Title>
      <View className="gap-3 px-5 pt-5">
        {personIds.map((who) => {
          const { needsOk, text } = summaryFor(who, approvals);
          return (
            <PressableFeedback
              key={who}
              onPress={() => router.push(`/person/${who}`)}
              accessibilityRole="button"
              accessibilityLabel={`${people[who].name}, ${records[who].role}. ${needsOk ? 'Needs your OK: ' : ''}${text}`}
              className="flex-row items-center gap-3.5 bg-soft p-4"
              style={{ borderRadius: 22 }}
            >
              <View className="size-14 overflow-hidden rounded-full" style={{ backgroundColor: personColors[who].fill }}>
                <Image source={portraits[who]} style={{ width: 56, height: 56, transform: [{ scale: 1.12 }] }} />
              </View>
              <View className="flex-1">
                <Text className="text-start font-bold text-[17px] leading-[22px] text-ink">
                  {people[who].name}
                  <Text className="font-normal text-sm text-ink-2">  {records[who].role}</Text>
                </Text>
                <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{text}</Text>
                {needsOk && <View className="mt-1.5 flex-row"><Tag tone="need" text="Needs your OK" /></View>}
              </View>
              <Icon name="chevron" color={colors.ink3} size={18} />
            </PressableFeedback>
          );
        })}
      </View>

      {shared.length > 0 && (
        <View className="px-5 pt-8">
          <Text accessibilityRole="header" className="mb-1 text-start font-bold text-[17px] text-ink">For the whole family</Text>
          {shared.map((d, index) => (
            <RecordRow key={d.id} title={d.title} note={`${d.source} · ${d.when}`} href={`/document/${d.id}`} last={index === shared.length - 1} />
          ))}
        </View>
      )}
    </ScrollView>
  );
}
