import { Image } from 'expo-image';
import { PressableFeedback } from 'heroui-native';
import { Text, View } from 'react-native';

import { portraits } from '@/components/art';
import { people, personIds } from '@/data/demo';
import type { Owner } from '@/data/documents';
import { personColors } from '@/theme/colors';

export const ownerName = (owner: Owner) => (owner === 'family' ? 'Whole family' : people[owner].name);

type OwnerChipsProps = {
  value: Owner | null;
  onChange: (owner: Owner) => void;
  options?: Owner[];
};

/** Picks who a document belongs to. */
export function OwnerChips({ value, onChange, options = [...personIds, 'family'] }: OwnerChipsProps) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Who is this for?" className="flex-row flex-wrap gap-2">
      {options.map((owner) => {
        const selected = owner === value;
        return (
          <PressableFeedback
            key={owner}
            onPress={() => onChange(owner)}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            className={`min-h-11 flex-row items-center gap-2 rounded-full pe-4 ${owner === 'family' ? 'ps-4' : 'ps-2'} ${selected ? 'bg-wine' : 'bg-soft'}`}
          >
            {owner !== 'family' && (
              <View className="size-7 overflow-hidden rounded-full" style={{ backgroundColor: personColors[owner].fill }}>
                <Image source={portraits[owner]} style={{ width: 28, height: 28, transform: [{ scale: 1.12 }] }} />
              </View>
            )}
            <Text className={`font-semibold text-[15px] ${selected ? 'text-white' : 'text-ink'}`}>{ownerName(owner)}</Text>
          </PressableFeedback>
        );
      })}
    </View>
  );
}
