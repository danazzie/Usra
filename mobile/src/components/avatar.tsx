import { Image } from 'expo-image';
import { View } from 'react-native';

import { usePeople } from '@/state/people';

/** A person's portrait in their colour. */
export function Avatar({ who, size }: { who: string; size: number }) {
  const { look } = usePeople();
  const l = look(who);
  return (
    <View className="overflow-hidden rounded-full" style={{ width: size, height: size, backgroundColor: l.fill }}>
      <Image source={l.portrait} style={{ width: size, height: size, transform: [{ scale: 1.12 }] }} />
    </View>
  );
}
