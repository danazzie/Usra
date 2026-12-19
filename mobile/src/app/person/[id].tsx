import { Image } from 'expo-image';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import { AllergiesCard } from '@/components/allergies';
import { portraits } from '@/components/art';
import { DecisionList } from '@/components/decision-list';
import { Icon } from '@/components/icons';
import { RecordRow } from '@/components/record-row';
import { PushedScreen } from '@/components/screen';
import { pendingDecisions } from '@/data/decisions';
import { people, personIds, type PersonId } from '@/data/demo';
import { records, suppliesFor, upcomingFor } from '@/data/records';
import { useDemo } from '@/state/demo-state';
import { colors, personColors } from '@/theme/colors';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="px-5 pt-8">
      <Text accessibilityRole="header" className="mb-1 text-start font-bold text-[17px] text-ink">{title}</Text>
      {children}
    </View>
  );
}

function InsuranceCard({ name, number }: { name: string; number: string }) {
  const [shown, setShown] = useState(false);
  return (
    <View className="mt-2 bg-wine p-[18px]" style={{ borderRadius: 18 }}>
      <Text className="text-start font-bold text-base text-white">Doha Health Plan</Text>
      <Text className="mt-4 text-start font-normal text-sm text-white">{name}</Text>
      <View className="flex-row items-center justify-between gap-3">
        <Text
          accessibilityLabel={shown ? number : `Card number hidden, ends in ${number.slice(-2)}`}
          className="shrink text-start font-semibold text-lg text-white"
        >
          {shown ? number : `•••• •••• ${number.slice(-2)}`}
        </Text>
        <PressableFeedback
          onPress={() => setShown(!shown)}
          accessibilityRole="button"
          accessibilityLabel={shown ? 'Hide card number' : 'Show card number'}
          className="min-h-11 justify-center rounded-full bg-white px-4"
        >
          <Text className="font-bold text-sm text-wine">{shown ? 'Hide' : 'Show'}</Text>
        </PressableFeedback>
      </View>
    </View>
  );
}

function PersonRecordScreen({ who }: { who: PersonId }) {
  const router = useRouter();
  const { approvals, documents } = useDemo();
  const record = records[who];
  const decisions = pendingDecisions(approvals).filter((d) => d.who === who);
  const upcoming = upcomingFor(who, approvals);
  const supplies = suppliesFor(who, approvals);
  const filed = documents.filter((d) => d.owner === who);
  const documentCount = filed.length + record.olderDocuments.length;

  return (
    <PushedScreen>
      <View className="flex-row items-center gap-3.5 px-5 pb-5 pt-1">
        <View className="size-16 overflow-hidden rounded-full" style={{ backgroundColor: personColors[who].fill }}>
          <Image source={portraits[who]} style={{ width: 64, height: 64, transform: [{ scale: 1.12 }] }} />
        </View>
        <View className="flex-1">
          <Text accessibilityRole="header" className="text-start font-display text-[28px] leading-[34px] text-ink">{people[who].name}</Text>
          <Text className="text-start font-normal text-[15px] text-ink-2">
            {who === 'mama' ? `${record.fullName} · ${record.role}` : record.role}
          </Text>
        </View>
      </View>

      <View className="gap-3 px-5">
        <AllergiesCard who={who} />
        {record.conditions && (
          <View className="bg-soft p-[18px]" style={{ borderRadius: 22 }}>
            <Text accessibilityRole="header" className="text-start font-semibold text-sm text-ink-2">Ongoing conditions</Text>
            <Text className="mt-0.5 text-start font-bold text-xl leading-[26px] text-ink">{record.conditions.text}</Text>
            <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{record.conditions.source}</Text>
          </View>
        )}
      </View>

      {decisions.length > 0 && (
        <View className="pt-8">
          <Text accessibilityRole="header" className="px-5 text-start font-bold text-[17px] text-ink">Needs your OK</Text>
          <View className="-mt-2"><DecisionList showChannel decisions={decisions} onReview={(href) => router.push(href)} /></View>
        </View>
      )}

      <Section title="Coming up this week">
        {upcoming.length > 0
          ? upcoming.map(({ id, title, when, place, item }, index) => (
              <RecordRow key={id} title={title} note={when} detail={place} href={item.href} last={index === upcoming.length - 1} />
            ))
          : <Text className="py-2 text-start font-normal text-[15px] text-ink-2">Nothing planned.</Text>}
      </Section>

      {supplies.length > 0 && (
        <Section title="Medicines and supplies">
          {supplies.map(({ name, from, status, href }, index) => (
            <RecordRow key={name} title={name} note={status} detail={from} href={href} last={index === supplies.length - 1} />
          ))}
        </Section>
      )}

      <Section title="Documents">
        {documentCount === 0 && <Text className="py-2 text-start font-normal text-[15px] text-ink-2">No documents yet.</Text>}
        {filed.map((d) => <RecordRow key={d.id} title={d.title} note={`${d.source} · ${d.when}`} href={`/document/${d.id}`} />)}
        {record.olderDocuments.map(({ title, when }) => <RecordRow key={title} title={title} note={when} />)}
        <PressableFeedback onPress={() => router.push('/add')} accessibilityRole="button" className="min-h-12 flex-row items-center gap-2">
          <Icon name="plus" color={colors.wine} size={18} strokeWidth={2.2} />
          <Text className="font-bold text-[15px] text-wine">Add a document</Text>
        </PressableFeedback>
      </Section>

      <Section title="Insurance card">
        <InsuranceCard name={record.fullName} number={record.insuranceNumber} />
      </Section>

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

export default function PersonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const who = personIds.find((person) => person === id);
  return who ? <PersonRecordScreen key={who} who={who} /> : <Redirect href="/family" />;
}
