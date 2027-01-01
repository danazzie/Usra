import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { api, ApiError } from '@/api/client';
import { Icon, type IconName } from '@/components/icons';
import { PushedScreen, Title } from '@/components/screen';
import { InlineError } from '@/components/states';
import { uploadFile, type PickedFile } from '@/state/inbox';
import { colors } from '@/theme/colors';
import { section } from '@/theme/web';

const photo = (asset: ImagePicker.ImagePickerAsset, channel: PickedFile['channel']): PickedFile => ({
  uri: asset.uri,
  name: asset.fileName ?? 'Photo.jpg',
  type: asset.mimeType ?? 'image/jpeg',
  source: 'Photo',
  channel,
});

async function takePhoto(): Promise<PickedFile | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) throw new Error('Usra needs your permission to use the camera. You can choose a photo instead.');
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 });
  return result.canceled ? null : photo(result.assets[0], 'camera');
}

async function choosePhoto(): Promise<PickedFile | null> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
  return result.canceled ? null : photo(result.assets[0], 'app_upload');
}

async function choosePdf(): Promise<PickedFile | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
  if (result.canceled) return null;
  const asset = result.assets[0];
  return { uri: asset.uri, name: asset.name, type: 'application/pdf', source: 'PDF', channel: 'app_upload' };
}

function Choice({ icon, label, onPress, disabled }: { icon: IconName; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <PressableFeedback
      onPress={onPress}
      isDisabled={disabled}
      accessibilityRole="button"
      className={`min-h-[60px] flex-row items-center gap-3.5 border-b border-rule ${disabled ? 'opacity-50' : ''}`}
    >
      <View className="size-10 items-center justify-center rounded-full bg-blush">
        <Icon name={icon} color={colors.wine} size={20} />
      </View>
      <Text className="flex-1 text-start font-semibold text-base text-ink">{label}</Text>
      <Icon name="chevron" color={colors.ink3} size={18} />
    </PressableFeedback>
  );
}

/** IN1: add a photo, screenshot or PDF. Usra starts reading as soon as it arrives. */
export default function AddScreen() {
  const router = useRouter();
  const client = useQueryClient();
  const { person } = useLocalSearchParams<{ person?: string }>();
  const [problem, setProblem] = useState<unknown>(null);
  const [sending, setSending] = useState(false);
  const samples = useQuery({ queryKey: ['samples'], queryFn: () => api<{ samples: { id: string; label: string }[] }>('/inbox/samples') });

  const open = async (send: () => Promise<{ id?: string; duplicateOf?: string } | null>) => {
    setProblem(null);
    setSending(true);
    try {
      const result = await send();
      if (!result) return;
      await client.invalidateQueries({ queryKey: ['inbox'] });
      if (result.duplicateOf) router.replace({ pathname: '/document/[id]', params: { id: result.duplicateOf, again: '1' } });
      else if (result.id) router.replace({ pathname: '/document/[id]', params: { id: result.id } });
    } catch (error) {
      setProblem(error instanceof ApiError || (error instanceof Error && error.message.startsWith('Usra')) ? error : new Error('That couldn’t be opened. Please try another.'));
    } finally {
      setSending(false);
    }
  };
  const pick = (picker: () => Promise<PickedFile | null>) =>
    open(async () => {
      const file = await picker();
      return file ? uploadFile(file, person) : null;
    });

  return (
    <PushedScreen onClose={() => (router.canGoBack() ? router.back() : router.replace('/inbox'))}>
      <Title note="Pharmacy orders, letters, cards and reports. Usra reads it and asks you before anything is saved.">Add a document</Title>
      <View className="px-5 pt-4">
        <Choice icon="camera" label="Take a photo" disabled={sending} onPress={() => pick(takePhoto)} />
        <Choice icon="image" label="Choose a photo or screenshot" disabled={sending} onPress={() => pick(choosePhoto)} />
        <Choice icon="doc" label="Choose a PDF" disabled={sending} onPress={() => pick(choosePdf)} />
        <Choice icon="mic" label="Say it or type it" disabled={sending} onPress={() => router.replace('/voice')} />
        {sending && (
          <View accessibilityLiveRegion="polite" className="mt-4 flex-row items-center gap-2.5">
            <ActivityIndicator color={colors.wine} />
            <Text className="font-normal text-[15px] text-ink-2">Sending it to Usra…</Text>
          </View>
        )}
        <InlineError error={problem} />
      </View>
      <View className="px-5 pt-8">
        <Text accessibilityRole="header" {...section} className="text-start font-bold text-[17px] text-ink">Try a sample</Text>
        <Text className="mb-1 mt-1 text-start font-normal text-sm leading-5 text-ink-2">
          Photos of made-up letters for the demo family.
        </Text>
        {samples.data?.samples.map((s) => (
          <Choice key={s.id} icon="doc" label={s.label} disabled={sending}
            onPress={() => open(() => api<{ id?: string; duplicateOf?: string }>('/inbox/sample', { body: { sample: s.id } }))} />
        ))}
      </View>
    </PushedScreen>
  );
}
