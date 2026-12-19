import { useRouter } from 'expo-router';
import { View } from 'react-native';

import { ApprovalCard } from '@/components/approval-card';
import { Facts, PushedScreen, Title } from '@/components/screen';
import { dentists, week } from '@/data/demo';
import { useDemo } from '@/state/demo-state';

export default function ConfirmBookingScreen() {
  const router = useRouter();
  const { approvals, bookDentist } = useDemo();
  const dentist = dentists[approvals.dentist];

  const approve = () => {
    bookDentist();
    // Clear the earlier steps so going back cannot book a second time.
    router.dismissAll();
    router.push('/booking/done');
  };

  return (
    <PushedScreen step="3 of 4">
      <Title note={dentist.name}>{`Book ${week[dentist.day].long} at ${dentist.time.replace(' ', '\u00a0')}?`}</Title>
      <View className="px-5 py-[18px]">
        <Facts rows={[['Who', 'Omar, 6'], ['Where', dentist.distance], ['Your day', dentist.note], ['Your plan', dentist.network.text], ['Reminder', 'The evening before']]} />
      </View>
      <ApprovalCard
        title="Usra will book online and share"
        will={["Omar's name, date of birth and insurance card", "Your phone number for the clinic's reminder"]}
        wont={['No payment. The clinic confirms any co-pay at check-in.']}
        holdLabel="Hold to book"
        onApprove={approve}
        warning={dentist.network.tone === 'wait' ? `${dentist.network.text}. Ask the clinic what you would pay.` : undefined}
        otherAnswers={[
          { label: 'Not now', onPress: () => router.dismissAll() },
          { label: 'Change dentist', onPress: () => router.back() },
        ]}
      />
    </PushedScreen>
  );
}
