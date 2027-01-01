import { Stack } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';

import { Operator } from '@/components/operator';
import { Welcome } from '@/components/welcome';
import { ErrorState } from '@/components/states';
import { useMe } from '@/state/session';
import { PeopleProvider, WeekViewProvider } from '@/state/people';
import { DemoProvider } from '@/state/demo-state';
import { colors } from '@/theme/colors';

/** Everything after sign-in. A first-time user names themself before anything else. */
export default function AppLayout() {
  const me = useMe();
  if (me.isPending) {
    return <View className="flex-1 items-center justify-center bg-white"><ActivityIndicator color={colors.wine} /></View>;
  }
  if (me.isError) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;
  if (me.data.operator) return <Operator me={me.data} />;
  if (!me.data.household) return <Welcome />;
  return (
    <PeopleProvider me={me.data}>
      <WeekViewProvider>
        <DemoProvider>
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#FFFFFF' } }} />
        </DemoProvider>
      </WeekViewProvider>
    </PeopleProvider>
  );
}
