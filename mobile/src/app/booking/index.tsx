import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';

import { DocumentPaper } from '@/components/document-paper';
import { ActionButton, Facts, ForPerson, PushedScreen, Title } from '@/components/screen';
import { visitSummaryPaper } from '@/data/documents';

const workDone = [
  "Found children's dentists near home in Al Waab",
  'Checked which ones your plan lists in its network',
  'Compared their times with your calendar',
];

export default function BookingStartScreen() {
  const router = useRouter();
  return (
    <PushedScreen
      step="1 of 4"
      footer={
        <>
          <ActionButton label="See 3 dentists" onPress={() => router.push('/booking/choose')} />
          <ActionButton quiet label="Not now" onPress={() => router.back()} />
        </>
      }
    >
      <ForPerson who="omar" />
      <Title note="Usra read what the doctor wrote. It doesn't interpret it.">One follow-up in Omar&apos;s visit summary</Title>
      <View className="gap-4 px-5 pt-[18px]">
        <DocumentPaper paper={visitSummaryPaper} />
        <Facts rows={[['Action', 'Book a dental check-up'], ['By', '6 January 2027']]} />
        <View>
          <Text accessibilityRole="header" className="mb-1.5 text-start font-bold text-[17px] text-ink">What Usra did</Text>
          {workDone.map((text, index) => (
            <View key={text} className="flex-row items-center gap-2.5 py-[7px]">
              <View className="size-6 items-center justify-center rounded-full bg-blush">
                <Text className="font-bold text-xs text-wine">{index + 1}</Text>
              </View>
              <Text className="flex-1 text-start font-normal text-[14.5px] leading-[21px] text-ink">{text}</Text>
            </View>
          ))}
        </View>
      </View>
    </PushedScreen>
  );
}
