import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { View } from 'react-native';

import { clinicIllustration } from '@/components/art';
import { ActionButton, PushedScreen, Title } from '@/components/screen';
import { Step } from '@/components/steps';
import { dentists, monthName, week } from '@/data/demo';
import { useDemo } from '@/state/demo-state';
import { colors } from '@/theme/colors';

export default function BookingDoneScreen() {
  const router = useRouter();
  const { approvals, setDay, setFilter } = useDemo();
  const dentist = dentists[approvals.dentist];
  const day = week[dentist.day];

  const seeInCalendar = () => {
    setDay(dentist.day);
    setFilter('all');
    router.dismissAll();
    router.push('/week');
  };

  return (
    <PushedScreen step="4 of 4" onClose={() => router.dismissAll()} footer={<ActionButton label={`See it on ${day.long}`} onPress={seeInCalendar} />}>
      <Title note={`${dentist.name} · ${day.short} ${day.date} Dec at ${dentist.time}`}>Omar&apos;s check-up is booked</Title>
      <View className="px-5 pt-4">
        <Image
          source={clinicIllustration}
          accessibilityLabel="Omar and his mother walking hand in hand to an arched clinic doorway"
          style={{ width: '100%', aspectRatio: 4 / 3, borderTopLeftRadius: 170, borderTopRightRadius: 170, borderBottomLeftRadius: 18, borderBottomRightRadius: 18, backgroundColor: colors.artBackground }}
        />
      </View>
      <View className="pt-5">
        <Step state="done" title="Booked with the clinic" note={`Reference ${dentist.reference}`} />
        <Step state="done" title="Added to your calendar" note={`${day.long} ${day.date} ${monthName}, ${dentist.time} to ${dentist.ends}`} />
        <Step state="done" title="Reminder set" note={`${week[dentist.day - 1].long} evening at 8:00 pm`} />
        <Step state="later" title="After the visit" note="Drop the dentist's notes in Inbox and Usra updates Omar's record." last />
      </View>
    </PushedScreen>
  );
}
