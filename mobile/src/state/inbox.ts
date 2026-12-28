import { useQuery } from '@tanstack/react-query';
import { Platform } from 'react-native';

import { api } from '@/api/client';
import type { InboxDetail, InboxSummary } from '@/api/types';

const busy = (items?: { state: string }[]) => !!items?.some((i) => i.state === 'reading');

/** The Inbox. Checks again every few seconds while Usra is reading something. */
export const useInbox = () =>
  useQuery({
    queryKey: ['inbox'],
    queryFn: () => api<{ items: InboxSummary[] }>('/inbox').then((r) => r.items),
    refetchInterval: (q) => (busy(q.state.data) ? 2500 : false),
  });

export const useInboxItem = (id: string) =>
  useQuery({
    queryKey: ['inbox', id],
    queryFn: () => api<InboxDetail>(`/inbox/${id}`),
    refetchInterval: (q) => (q.state.data?.state === 'reading' ? 2000 : false),
  });

/** Documents that wait for the person: a question, a check, or a problem. */
export const waiting = (items: InboxSummary[] = []) => items.filter((i) => i.state === 'owner' || i.state === 'review' || i.state === 'problem');

export type PickedFile = { uri: string; name: string; type: string; source: 'Photo' | 'PDF'; channel: 'camera' | 'app_upload' };

/** Sends a picked photo or PDF. On the web the picker gives a blob URL, on a phone a file URI. */
export async function uploadFile(file: PickedFile, personId?: string) {
  const form = new FormData();
  if (Platform.OS === 'web') {
    const blob = await (await fetch(file.uri)).blob();
    form.append('file', new File([blob], file.name, { type: file.type || blob.type }));
  } else {
    form.append('file', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
  }
  form.append('channel', file.channel);
  if (personId) form.append('personId', personId);
  return api<{ id?: string; duplicateOf?: string }>('/inbox', { form });
}
