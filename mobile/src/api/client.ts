import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * The Usra server on the Mac. In Expo Go the phone reaches it on the same
 * address as the Metro bundler (the Mac's Wi-Fi address), port 8787.
 * Set EXPO_PUBLIC_API_URL to point somewhere else.
 */
function baseUrl() {
  if (process.env.EXPO_PUBLIC_API_URL) return process.env.EXPO_PUBLIC_API_URL;
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  if (Platform.OS === 'web' || !host) return 'http://localhost:8787';
  return `http://${host}:8787`;
}
export const API_URL = baseUrl();

const TOKEN_KEY = 'usra.session';
let token: string | null = null;

export const tokenStore = {
  async load() {
    token = Platform.OS === 'web' ? globalThis.localStorage?.getItem(TOKEN_KEY) ?? null : await SecureStore.getItemAsync(TOKEN_KEY);
    return token;
  },
  async save(value: string | null) {
    token = value;
    if (Platform.OS === 'web') {
      if (value) globalThis.localStorage?.setItem(TOKEN_KEY, value); else globalThis.localStorage?.removeItem(TOKEN_KEY);
    } else if (value) await SecureStore.setItemAsync(TOKEN_KEY, value);
    else await SecureStore.deleteItemAsync(TOKEN_KEY);
  },
};

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

/** Called when the server says the session is over. */
let onSignedOut: () => void = () => {};
export const setSignedOutHandler = (fn: () => void) => { onSignedOut = fn; };

export async function api<T>(path: string, init: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: init.method ?? (init.body || init.form ? 'POST' : 'GET'),
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: init.form ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
    });
  } catch {
    throw new ApiError(__DEV__ ? `Can’t reach Usra. Is the server running on your Mac (${API_URL})?` : 'Can’t reach Usra. Check your internet connection and try again.', 0);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && token) onSignedOut();
    throw new ApiError((data as { message?: string }).message ?? 'Something went wrong.', response.status);
  }
  return data as T;
}
