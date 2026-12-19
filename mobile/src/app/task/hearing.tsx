import { View } from 'react-native';

import { ActionButton, ForPerson, PushedScreen, Title } from '@/components/screen';
import { Tag } from '@/components/status';
import { Step } from '@/components/steps';
import { Bubble, Thread } from '@/components/thread';
import { useDemo } from '@/state/demo-state';

export default function HearingScreen() {
  const { approvals, setHearingCallStopped } = useDemo();
  const stopped = approvals.hearingCallStopped;

  return (
    <PushedScreen
      footer={
        stopped
          ? <ActionButton label="Let Usra call at 11:00" onPress={() => setHearingCallStopped(false)} />
          : <ActionButton quiet label="Stop this call" onPress={() => setHearingCallStopped(true)} />
      }
    >
      <ForPerson who="mama"><Tag tone="soft" icon="phone" text="Phone call" /></ForPerson>
      <Title note={stopped ? 'You stopped this call. Usra will not phone the clinic.' : undefined}>Hearing aid service</Title>
      <View className="pt-5">
        <Step state="done" title="Service is due" note="Mama's audiology letter from June says to service her hearing aids every 6 months." />
        <Step state="done" title="Mama said Usra can call for her" note="She gave permission in October. She can change it any time." last={stopped} />
        {!stopped && (
          <>
            <Step state="now" icon="phone" title="Calling Pearl Hearing Care at 11:00" note="Usra asks for a weekday morning, when Mama is usually free, and mentions Doha Health Plan.">
              <Thread icon="phone" title="What Usra will say">
                <Bubble from="usra" text="Hello, this is Usra, an assistant calling for Huda A. Her hearing aids are due for their 6-month service. Do you have a weekday morning slot next week?" />
              </Thread>
            </Step>
            <Step state="later" title="You or Mama approve the time" note="Nothing is booked until one of you says yes." last />
          </>
        )}
      </View>
    </PushedScreen>
  );
}
