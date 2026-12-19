import { Image } from 'expo-image';
import { Redirect, useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { Icon } from '@/components/icons';
import { OwnerChips } from '@/components/owner-chips';
import { ActionButton, PushedScreen, Title } from '@/components/screen';
import type { Owner, PickedFile } from '@/data/documents';
import { useDemo } from '@/state/demo-state';
import { colors } from '@/theme/colors';
import { inputAlign } from '@/theme/direction';

function NewDocument({ file }: { file: PickedFile }) {
  const router = useRouter();
  const { addDocument } = useDemo();
  const [name, setName] = useState(file.source === 'PDF' ? file.name : '');
  const [owner, setOwner] = useState<Owner>('sara');

  const save = () => {
    addDocument({ title: name.trim() || file.name, source: file.source, owner, imageUri: file.imageUri });
    router.dismissAll();
    router.navigate('/inbox');
  };

  return (
    <PushedScreen footer={<ActionButton label="File it" onPress={save} />}>
      <Title note="Usra can't read your own documents in this demo yet, so please tell it what this is.">What is this?</Title>
      <View className="gap-5 px-5 pt-5">
        {file.imageUri ? (
          <Image
            source={{ uri: file.imageUri }}
            accessibilityLabel="The photo you picked"
            contentFit="contain"
            style={{ width: '100%', height: 240, borderRadius: 14, backgroundColor: colors.artBackground }}
          />
        ) : (
          <View className="flex-row items-center gap-3 bg-soft px-4 py-4" style={{ borderRadius: 14 }}>
            <Icon name="doc" color={colors.wine} />
            <Text numberOfLines={2} className="flex-1 text-start font-semibold text-[15px] text-ink">{file.name}</Text>
          </View>
        )}
        <View className="gap-2">
          <Text className="text-start font-bold text-[17px] text-ink">Name</Text>
          <TextInput
            style={inputAlign}
            value={name}
            onChangeText={setName}
            placeholder="For example, Blood test letter"
            placeholderTextColor={colors.ink2}
            accessibilityLabel="Document name"
            returnKeyType="done"
            maxLength={80}
            className="min-h-12 rounded-full bg-soft px-5 font-normal text-base text-ink"
          />
        </View>
        <View className="gap-2.5">
          <Text accessibilityRole="header" className="text-start font-bold text-[17px] text-ink">Who is it for?</Text>
          <OwnerChips value={owner} onChange={setOwner} />
        </View>
        <Text className="text-start font-normal text-sm leading-5 text-ink-2">
          It isn&apos;t sent anywhere. Usra forgets it when you close the app.
        </Text>
      </View>
    </PushedScreen>
  );
}

export default function NewDocumentScreen() {
  const { pickedFile } = useDemo();
  return pickedFile ? <NewDocument file={pickedFile} /> : <Redirect href="/add" />;
}
