import { Image } from 'expo-image';
import { Text, View } from 'react-native';

import { usePeople } from '@/state/people';

/** A person's portrait in their colour, or their initial when there is no portrait for them. */
export function Avatar({ who, size }: { who: string; size: number }) {
  const { look, name } = usePeople();
  const l = look(who);
  return (
    <View className="items-center justify-center overflow-hidden rounded-full" style={{ width: size, height: size, backgroundColor: l.fill }}>
      {l.portrait === null ? (
        <Text accessible={false} className="font-bold text-ink" style={{ fontSize: size * 0.44, lineHeight: size * 0.6 }}>{name(who).slice(0, 1)}</Text>
      ) : (
        <Image source={l.portrait} style={{ width: size, height: size, transform: [{ scale: 1.12 }] }} />
      )}
    </View>
  );
}
