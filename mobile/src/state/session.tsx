import { QueryClient, QueryClientProvider, focusManager, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, use, useEffect, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';

import { api, setSignedOutHandler, tokenStore } from '@/api/client';
import type { Me } from '@/api/types';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 15_000 } } });

type Session = {
  status: 'loading' | 'signedOut' | 'signedIn';
  signIn: (token: string) => Promise<void>;
  signOut: () => Promise<void>;
};
const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Session['status']>('loading');

  useEffect(() => {
    tokenStore.load().then((t) => setStatus(t ? 'signedIn' : 'signedOut'));
    const sub = AppState.addEventListener('change', (s) => {
      if (Platform.OS !== 'web') focusManager.setFocused(s === 'active');
    });
    return () => sub.remove();
  }, []);

  const signOut = async () => {
    await api('/sign-out', { method: 'POST' }).catch(() => {});
    await tokenStore.save(null);
    queryClient.clear();
    setStatus('signedOut');
  };
  useEffect(() => setSignedOutHandler(() => { tokenStore.save(null); queryClient.clear(); setStatus('signedOut'); }), []);

  return (
    <QueryClientProvider client={queryClient}>
      <SessionContext
        value={{
          status,
          signIn: async (token) => { await tokenStore.save(token); setStatus('signedIn'); },
          signOut,
        }}
      >
        {children}
      </SessionContext>
    </QueryClientProvider>
  );
}

export function useSession() {
  const s = use(SessionContext);
  if (!s) throw new Error('useSession must be used inside SessionProvider');
  return s;
}

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/me') });
export const useRefresh = () => {
  const client = useQueryClient();
  return () => client.invalidateQueries();
};
