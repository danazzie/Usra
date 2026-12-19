import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/icons';
import { PushedScreen, Title } from '@/components/screen';
import { samples, type PickedFile, type SampleId } from '@/data/documents';
import { useDemo } from '@/state/demo-state';
import { colors } from '@/theme/colors';

const sampleIds = Object.keys(samples) as SampleId[];

async function takePhoto(): Promise<PickedFile | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) throw new Error('Usra needs your permission to use the camera. You can choose a photo instead.');
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 });
  return result.canceled ? null : { source: 'Photo', name: 'Photo', imageUri: result.assets[0].uri };
}

async function choosePhoto(): Promise<PickedFile | null> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
  return result.canceled ? null : { source: 'Photo', name: 'Photo', imageUri: result.assets[0].uri };
}

async function choosePdf(): Promise<PickedFile | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', base64: false });
  return result.canceled ? null : { source: 'PDF', name: result.assets[0].name.replace(/\.pdf$/i, '') };
}

function Choice({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <PressableFeedback onPress={onPress} accessibilityRole="button" className="min-h-[60px] flex-row items-center gap-3.5 border-b border-rule">
      <View className="size-10 items-center justify-center rounded-full bg-blush">
        <Icon name={icon} color={colors.wine} size={20} />
      </View>
      <Text className="flex-1 text-start font-semibold text-base text-ink">{label}</Text>
      <Icon name="chevron" color={colors.ink3} size={18} />
    </PressableFeedback>
  );
}

export default function AddScreen() {
  const router = useRouter();
  const { setPickedFile } = useDemo();
  const [problem, setProblem] = useState('');

  const pick = async (open: () => Promise<PickedFile | null>, failed: string) => {
    setProblem('');
    try {
      const file = await open();
      if (!file) return;
      setPickedFile(file);
      router.push('/document/new');
    } catch (error) {
      setProblem(error instanceof Error && error.message.startsWith('Usra') ? error.message : failed);
    }
  };

  return (
    <PushedScreen onClose={() => (router.canGoBack() ? router.back() : router.replace('/inbox'))}>
      <Title note="Pharmacy orders, letters, cards and reports.">Add a document</Title>
      <View className="px-5 pt-4">
        <Choice icon="camera" label="Take a photo" onPress={() => pick(takePhoto, "The camera isn't available here. You can choose a photo instead.")} />
        <Choice icon="image" label="Choose a photo or screenshot" onPress={() => pick(choosePhoto, "That photo couldn't be opened. Please try another.")} />
        <Choice icon="doc" label="Choose a PDF" onPress={() => pick(choosePdf, "That file couldn't be opened. Please try another.")} />
        {problem !== '' && (
          <View accessibilityLiveRegion="polite" className="mt-4 bg-wait px-3.5 py-3" style={{ borderRadius: 12 }}>
            <Text className="text-start font-semibold text-sm leading-5 text-wait-ink">{problem}</Text>
          </View>
        )}
      </View>
      <View className="px-5 pt-8">
        <Text accessibilityRole="header" className="text-start font-bold text-[17px] text-ink">Try a sample</Text>
        <Text className="mb-1 mt-1 text-start font-normal text-sm leading-5 text-ink-2">See what Usra does with a document. These are made up.</Text>
        {sampleIds.map((id) => (
          <Choice key={id} icon={samples[id].source === 'Screenshot' ? 'image' : 'doc'} label={samples[id].button} onPress={() => router.push(`/document/check?sample=${id}`)} />
        ))}
      </View>
    </PushedScreen>
  );
}
