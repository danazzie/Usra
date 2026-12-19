import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';

import { ApprovalCard } from '@/components/approval-card';
import { Icon } from '@/components/icons';
import { ActionButton, ForPerson, PushedScreen, Title } from '@/components/screen';
import { Tag } from '@/components/status';
import { Step } from '@/components/steps';
import { Bubble, Thread } from '@/components/thread';
import { useDemo } from '@/state/demo-state';
import { colors } from '@/theme/colors';

function Decision() {
  const router = useRouter();
  const { approvals, answerInsuranceCard } = useDemo();

  switch (approvals.insuranceCard) {
    case 'waiting':
      return (
        <ApprovalCard
          title="Send your insurance card to Corniche Optics?"
          reason="They need it to ask Doha Health Plan for pre-approval."
          will={['Front and back of your insurance card', 'Only in this WhatsApp chat']}
          wont={['Nothing else from your record', 'No payment. Usra asks before ordering.']}
          holdLabel="Hold to send"
          onApprove={() => answerInsuranceCard('sent')}
          otherAnswers={[
            { label: 'Not now', onPress: () => router.back() },
            { label: "Don't send", onPress: () => answerInsuranceCard('declined') },
          ]}
        />
      );
    case 'sent':
      return (
        <View accessibilityLiveRegion="polite" className="mx-5 flex-row gap-2.5 bg-ok px-[18px] py-4" style={{ borderRadius: 22 }}>
          <Icon name="check" color={colors.okInk} />
          <View className="flex-1">
            <Text className="text-start font-bold text-base text-ok-ink">Card sent at 9:42</Text>
            <Text className="text-start font-normal text-[15px] leading-[21px] text-ok-ink">I&apos;ll tell you when the insurer replies.</Text>
          </View>
        </View>
      );
    case 'declined':
      return (
        <View accessibilityLiveRegion="polite" className="mx-5 gap-3 bg-soft px-[18px] py-4" style={{ borderRadius: 22 }}>
          <View>
            <Text className="text-start font-bold text-base text-ink">You said no. Nothing was sent.</Text>
            <Text className="text-start font-normal text-[15px] leading-[21px] text-ink-2">Usra has stopped working on this.</Text>
          </View>
          <View className="flex-row">
            <ActionButton label="Review it again" onPress={() => answerInsuranceCard('waiting')} />
          </View>
        </View>
      );
  }
}

export default function LensesScreen() {
  const answer = useDemo().approvals.insuranceCard;
  const sent = answer === 'sent';

  return (
    <PushedScreen>
      <ForPerson who="sara"><Tag tone="soft" icon="chat" text="WhatsApp" /></ForPerson>
      <Title>Contact lenses</Title>
      <View className="pt-4"><Decision /></View>

      <Text accessibilityRole="header" className="px-5 pb-4 pt-8 text-start font-bold text-[17px] text-ink">How we got here</Text>
      <Step state="done" title="Found your lens prescription" note="From your eye test at Corniche Optics, March 2026. Same lenses as last time." />
      <Step state="done" title="Checked your insurance" note="Doha Health Plan lists optical cover with pre-approval. The amount isn't confirmed yet." />
      <Step state="done" title="You approved the first message" note="Today at 9:30. It shared your name, your lens request and your insurer's name." />
      <Step state={answer === 'waiting' ? 'now' : 'done'} icon={answer === 'waiting' ? 'chat' : 'check'} title="Messaged Corniche Optics" last={answer === 'declined'}>
        <Thread icon="chat" title="WhatsApp · Corniche Optics">
          <Bubble from="usra" time="9:31" text="Hello, this is Usra, messaging for Sara A. She'd like to reorder her monthly contact lenses, same prescription as March. Could you request pre-approval from Doha Health Plan?" />
          <Bubble from="them" time="9:36" text="Hi! Yes, we can. Please send a photo of her insurance card, front and back. Approval usually takes 1 to 2 days." />
          {sent && (
            <>
              <Bubble from="usra" time="9:42" icon="card" text="Insurance card, front and back" />
              <Bubble from="them" time="9:44" text="Received, thank you. We'll message as soon as it's approved." />
            </>
          )}
        </Thread>
      </Step>
      {answer !== 'declined' && (
        <>
          <Step state={sent ? 'now' : 'later'} title="Insurer pre-approval" note="Usually 1 to 2 days. Usra keeps an eye on the chat." />
          <Step state="later" title="Confirm the order" note="You approve the final price before anything is ordered." last />
        </>
      )}
    </PushedScreen>
  );
}
