import { Tabs, usePathname } from 'expo-router';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icons';
import { countNeedsOk } from '@/data/demo';
import { countQuestions } from '@/data/documents';
import { useDemo } from '@/state/demo-state';
import { colors } from '@/theme/colors';

const tabs = [
  { name: 'index', title: 'Today', icon: 'today' },
  { name: 'inbox', title: 'Inbox', icon: 'inbox' },
  { name: 'usra', title: 'Usra', icon: 'usra' },
  { name: 'family', title: 'Family', icon: 'family' },
] as const;

export default function TabLayout() {
  const { bottom } = useSafeAreaInsets();
  const { approvals, documents } = useDemo();
  // Today already spells out what is waiting, so the dots only show on the other tabs.
  const onToday = usePathname() === '/';
  const waiting: Record<string, string | undefined> = onToday ? {} : {
    usra: countNeedsOk(approvals) > 0 ? 'needs your OK' : undefined,
    inbox: countQuestions(documents) > 0 ? 'has a question' : undefined,
  };
  const bottomPadding = Math.max(bottom, 14);
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.wine,
        tabBarInactiveTintColor: colors.ink3,
        tabBarLabelStyle: { fontFamily: 'InstrumentSans_600SemiBold', fontSize: 11.5 },
        tabBarStyle: {
          height: 58 + bottomPadding,
          paddingTop: 6,
          paddingBottom: bottomPadding,
          backgroundColor: colors.white,
          borderTopColor: colors.rule,
          borderTopWidth: 1,
          elevation: 0,
        },
      }}
    >
      {tabs.map(({ name, title, icon }) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title,
            tabBarAccessibilityLabel: waiting[name] ? `${title}, ${waiting[name]}` : title,
            tabBarIcon: ({ color }) => (
              <View>
                <Icon name={icon} color={String(color)} />
                {waiting[name] && (
                  <View className="absolute -end-2 -top-1 size-[13px] rounded-full border-2 border-white bg-wine" />
                )}
              </View>
            ),
          }}
        />
      ))}
    </Tabs>
  );
}
