import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';

import { api } from '@/api/client';

/** MS4: Usra prepares the order and the next screen asks. One already waiting is opened instead. */
export function useOrder() {
  const client = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: ({ personId, supplyId }: { personId: string; supplyId: string }) => api<{ id: string }>(`/people/${personId}/supplies/${supplyId}/reorder`, { body: {} }),
    onSuccess: async ({ id }, { personId }) => {
      await Promise.all(['tasks', 'reminders'].map((k) => client.invalidateQueries({ queryKey: [k] })).concat(client.invalidateQueries({ queryKey: ['person', personId] })));
      router.push(`/task/${id}`);
    },
  });
}
