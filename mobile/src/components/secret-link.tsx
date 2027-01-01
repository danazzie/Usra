import { useState } from 'react';
import { Platform, Share, Text, View } from 'react-native';

import { API_URL } from '@/api/client';
import { ActionButton } from '@/components/screen';

/** The server may be on the same site ("/api") or have its own address. */
export const fullLink = (path: string) => (Platform.OS === 'web' ? new URL(`${API_URL}${path}`, window.location.origin).href : `${API_URL}${path}`);

/** A link that is shown once: Usra keeps only a fingerprint of it. */
export function SendLink({ link, onDone }: { link: string; onDone: () => void }) {
  const [note, setNote] = useState<string | null>(null);
  const send = async () => {
    try {
      if (Platform.OS !== 'web') await Share.share({ message: link });
      else { await navigator.clipboard.writeText(link); setNote('Link copied.'); }
    } catch {
      setNote('That didn’t work. Press and hold the link above to copy it.');
    }
  };
  return (
    <View className="w-full gap-4">
      <Text selectable style={{ width: '100%', ...(Platform.OS === 'web' ? { overflowWrap: 'anywhere' } as object : {}) }} className="text-center font-normal text-[13px] leading-[18px] text-ink-2">{link}</Text>
      <View className="w-full flex-row gap-2.5">
        <ActionButton quiet label="Done" onPress={onDone} />
        <ActionButton label={Platform.OS === 'web' ? 'Copy the link' : 'Send the link'} onPress={send} />
      </View>
      {note && <Text accessibilityLiveRegion="polite" className="text-center font-semibold text-sm text-ink-2">{note}</Text>}
    </View>
  );
}
