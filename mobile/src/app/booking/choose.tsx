import { useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { Text, View } from 'react-native';

import { ActionButton, PushedScreen, Title } from '@/components/screen';
import { Tag } from '@/components/status';
import { dentistIds, dentists, week } from '@/data/demo';
import { useDemo } from '@/state/demo-state';
import { colors } from '@/theme/colors';

export default function ChooseDentistScreen() {
  const router = useRouter();
  const { approvals, pickDentist } = useDemo();
  return (
    <PushedScreen
      step="2 of 4"
      footer={<ActionButton label={`Continue with ${dentists[approvals.dentist].name}`} onPress={() => router.push('/booking/confirm')} />}
    >
      <Title note="Ranked by your calendar, travel time and what your plan lists. Coverage is confirmed by the clinic.">
        Three dentists for Omar&apos;s week
      </Title>
      <View accessibilityRole="radiogroup" className="gap-2.5 px-5 pt-[18px]">
        {dentistIds.map((id) => {
          const dentist = dentists[id];
          const day = week[dentist.day];
          const selected = id === approvals.dentist;
          return (
            <PressableFeedback
              key={id}
              onPress={() => pickDentist(id)}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              className="flex-row gap-3 p-4"
              style={{ borderRadius: 18, borderWidth: 2, borderColor: selected ? colors.wine : colors.rule, backgroundColor: selected ? '#FFFAFB' : colors.white }}
            >
              <View className="mt-px size-[22px] rounded-full" style={{ borderWidth: selected ? 7 : 2, borderColor: selected ? colors.wine : colors.ring }} />
              <View className="flex-1">
                <Text className="text-start font-bold text-base text-ink">{dentist.name}</Text>
                <Text className="mt-[3px] text-start font-normal text-[13px] text-ink-2">{dentist.specialty} · {dentist.distance}</Text>
                <Text className="mt-2 text-start font-semibold text-[14.5px] text-ink">{day.short} {day.date} Dec, {dentist.time}</Text>
                <Text className="mt-[3px] text-start font-normal text-[13px] text-ink-2">{dentist.note}</Text>
                <View className="mt-2 flex-row"><Tag tone={dentist.network.tone} text={dentist.network.text} /></View>
              </View>
            </PressableFeedback>
          );
        })}
      </View>
    </PushedScreen>
  );
}
