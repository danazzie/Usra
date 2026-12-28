import { useQuery } from '@tanstack/react-query';

import { api } from '@/api/client';
import type { PreventionItem, PreventionPage } from '@/api/types';

export const usePrevention = (personId: string, enabled = true) =>
  useQuery({ queryKey: ['prevention', personId], queryFn: () => api<PreventionPage>(`/people/${personId}/prevention`), enabled });

/** Due now or soon, and nobody has said "got it" for this date. */
export const needsAttention = (i: PreventionItem) =>
  (i.status === 'due' || i.status === 'soon') && i.reminder?.status !== 'acknowledged';
