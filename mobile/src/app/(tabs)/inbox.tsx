import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { careArt } from '@/components/art';
import { Icon } from '@/components/icons';
import { OwnerChips, ownerName } from '@/components/owner-chips';
import { Title } from '@/components/screen';
import { StatusLine } from '@/components/status';
import type { InboxDocument } from '@/data/documents';
import { useDemo } from '@/state/demo-state';
import { colors } from '@/theme/colors';

function Thumbnail({ document }: { document: InboxDocument }) {
  return (
    <View className="size-11 items-center justify-center overflow-hidden" style={{ borderRadius: 14, backgroundColor: colors.artBackground }}>
      {document.imageUri || document.art ? (
        <Image source={document.imageUri ? { uri: document.imageUri } : careArt[document.art!]} contentFit="cover" style={{ width: 44, height: 44 }} />
      ) : (
        <Icon name="doc" color={colors.wine} />
      )}
    </View>
  );
}

function Question({ document }: { document: InboxDocument }) {
  const router = useRouter();
  const { fileDocument } = useDemo();
  return (
    <View className="mx-5 mt-6 bg-blush p-[18px]" style={{ borderRadius: 22 }}>
      <Text className="text-start font-semibold text-sm text-blush-ink">{document.title}</Text>
      <Text accessibilityRole="header" className="mb-3 mt-1 text-start font-bold text-[17px] leading-[23px] text-deep">
        Is this for your own plan or the whole family&apos;s?
      </Text>
      <OwnerChips value={null} onChange={(owner) => fileDocument(document.id, owner)} options={['sara', 'family']} />
      <PressableFeedback
        onPress={() => router.push(`/document/${document.id}`)}
        accessibilityRole="button"
        className="mt-2 min-h-11 justify-center self-start"
      >
        <Text className="font-bold text-[15px] text-wine">Look at the letter</Text>
      </PressableFeedback>
    </View>
  );
}

function DocumentRow({ document, last }: { document: InboxDocument; last: boolean }) {
  const router = useRouter();
  const owner = ownerName(document.owner!);
  return (
    <PressableFeedback
      onPress={() => router.push(`/document/${document.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`${document.title}, ${owner}, ${document.when}${document.onCalendar ? ', added to Wednesday' : ''}`}
      className={`flex-row items-center gap-3 py-3.5 ${last ? '' : 'border-b border-rule'}`}
    >
      <Thumbnail document={document} />
      <View className="flex-1">
        <Text className="text-start font-bold text-base leading-[21px] text-ink">{document.title}</Text>
        <Text className="mt-0.5 text-start font-normal text-sm leading-5 text-ink-2">{owner} · {document.when}</Text>
        {document.onCalendar && (
          <View className="mt-1.5 flex-row"><StatusLine status={{ kind: 'done', text: 'Added to Wednesday' }} /></View>
        )}
      </View>
      <Icon name="chevron" color={colors.ink3} size={18} />
    </PressableFeedback>
  );
}

export default function InboxScreen() {
  const router = useRouter();
  const { top } = useSafeAreaInsets();
  const { documents } = useDemo();
  const questions = documents.filter((d) => d.owner === null);
  const filed = documents.filter((d) => d.owner !== null);

  return (
    <ScrollView className="flex-1 bg-white" contentContainerStyle={{ paddingTop: top + 14, paddingBottom: 28 }} showsVerticalScrollIndicator={false}>
      <Title note="Add a letter, card or screenshot. Usra files it to the right person.">Inbox</Title>
      <View className="px-5 pt-5">
        <PressableFeedback
          onPress={() => router.push('/add')}
          accessibilityRole="button"
          className="min-h-[52px] flex-row items-center justify-center gap-2 rounded-full bg-wine"
        >
          <Icon name="plus" color={colors.white} size={20} strokeWidth={2.2} />
          <Text className="font-bold text-base text-white">Add a document</Text>
        </PressableFeedback>
      </View>

      {questions.map((document) => <Question key={document.id} document={document} />)}

      <View className="px-5 pt-8">
        <Text accessibilityRole="header" className="mb-1 text-start font-bold text-[17px] text-ink">Filed this week</Text>
        {filed.map((document, index) => <DocumentRow key={document.id} document={document} last={index === filed.length - 1} />)}
      </View>
    </ScrollView>
  );
}
