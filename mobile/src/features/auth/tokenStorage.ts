import * as SecureStore from 'expo-secure-store';

import type { TokenPair } from '@/api/types';

// Tokens live in the OS keystore (Android Keystore / iOS Keychain), never in SQLite or
// AsyncStorage, and are never logged.
const ACCESS_KEY = 'auth.access';
const REFRESH_KEY = 'auth.refresh';

export const tokenStorage = {
  getAccess: () => SecureStore.getItemAsync(ACCESS_KEY),
  getRefresh: () => SecureStore.getItemAsync(REFRESH_KEY),

  async save(tokens: TokenPair): Promise<void> {
    await SecureStore.setItemAsync(ACCESS_KEY, tokens.access);
    await SecureStore.setItemAsync(REFRESH_KEY, tokens.refresh);
  },

  async clear(): Promise<void> {
    await SecureStore.deleteItemAsync(ACCESS_KEY);
    await SecureStore.deleteItemAsync(REFRESH_KEY);
  },
};
