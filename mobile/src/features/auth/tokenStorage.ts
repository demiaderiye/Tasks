import * as SecureStore from 'expo-secure-store';

import type { TokenPair } from '@/api/types';

// Tokens live in the OS keystore (Android Keystore / iOS Keychain), never in SQLite or
// AsyncStorage, and are never logged.
const ACCESS_KEY = 'auth.access';
const REFRESH_KEY = 'auth.refresh';

/** True while the authentication session it was taken in is still the current one. */
export type SessionCheck = () => boolean;

// The authentication session in use, in memory: each sign-in and each sign-out (or expiry)
// starts another, even for the same account. Work started in one session must not write
// tokens, local data or caches once it has ended (CLAUDE.md, session isolation).
let currentSession = 0;

// Token writes run one at a time, so a refresh's save can't interleave with a sign-out's
// clear and leave half of each.
let tokenWrites: Promise<unknown> = Promise.resolve();

function serializeTokenWrite<T>(write: () => Promise<T>): Promise<T> {
  const result = tokenWrites.then(write, write);
  tokenWrites = result.catch(() => undefined);
  return result;
}

async function writeTokens(tokens: TokenPair): Promise<void> {
  await SecureStore.setItemAsync(ACCESS_KEY, tokens.access);
  await SecureStore.setItemAsync(REFRESH_KEY, tokens.refresh);
}

export const tokenStorage = {
  getAccess: () => SecureStore.getItemAsync(ACCESS_KEY),
  getRefresh: () => SecureStore.getItemAsync(REFRESH_KEY),

  /** The current session's number; compare it to tell whether a session has ended. */
  session: () => currentSession,

  /** Checks, later, that the session current now hasn't ended. */
  sessionCheck(): SessionCheck {
    const session = currentSession;
    return () => session === currentSession;
  },

  /** Sign-in: a new session with these tokens. */
  save(tokens: TokenPair): Promise<void> {
    currentSession += 1;
    return serializeTokenWrite(() => writeTokens(tokens));
  },

  /**
   * Tokens from a refresh, stored only if `session` is still current: a refresh answered
   * after a sign-out or an account switch must not bring the old tokens back.
   */
  saveRefreshed(tokens: TokenPair, session: number): Promise<boolean> {
    return serializeTokenWrite(async () => {
      if (session !== currentSession) return false;
      await writeTokens(tokens);
      return true;
    });
  },

  /** Sign-out or expiry: the session ends. */
  clear(): Promise<void> {
    currentSession += 1;
    return serializeTokenWrite(async () => {
      await SecureStore.deleteItemAsync(ACCESS_KEY);
      await SecureStore.deleteItemAsync(REFRESH_KEY);
    });
  },
};
