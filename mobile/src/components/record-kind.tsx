import { Text, View } from 'react-native';

import type { RecordGroup } from '@/api/types';
import { Icon, type IconName } from '@/components/icons';

/** One look for each part of a record, the same everywhere. The word is always there too, never colour alone. */
export const recordKinds: Record<RecordGroup, { name: string; icon: IconName; fill: string; ink: string }> = {
  vaccinations: { name: 'Vaccinations', icon: 'syringe', fill: '#DFE5CD', ink: '#33501C' },
  visits: { name: 'Appointments', icon: 'today', fill: '#F3D9E2', ink: '#7B1434' },
  results: { name: 'Results', icon: 'flask', fill: '#DCDFF0', ink: '#353F78' },
  medicines: { name: 'Medicines', icon: 'pill', fill: '#F3D6C5', ink: '#74391A' },
  other: { name: 'Other', icon: 'doc', fill: '#F7F2EF', ink: '#6B5A60' },
};
export const recordGroups = Object.keys(recordKinds) as RecordGroup[];

export function KindBadge({ group, size = 40 }: { group: RecordGroup; size?: number }) {
  const k = recordKinds[group];
  return (
    <View className="items-center justify-center" style={{ width: size, height: size, borderRadius: size * 0.32, backgroundColor: k.fill }}>
      <Icon name={k.icon} color={k.ink} size={size * 0.54} />
    </View>
  );
}

/** A small icon and word, for rows that already show who it is about. */
export function KindLabel({ group, text }: { group: RecordGroup; text: string }) {
  const k = recordKinds[group];
  return (
    <View className="flex-row items-center gap-1 self-start rounded-full px-2 py-0.5" style={{ backgroundColor: k.fill }}>
      <Icon name={k.icon} color={k.ink} size={13} strokeWidth={2} />
      <Text className="font-semibold text-xs" style={{ color: k.ink }}>{text}</Text>
    </View>
  );
}
