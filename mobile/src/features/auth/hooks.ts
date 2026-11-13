import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useSQLiteContext } from 'expo-sqlite';

import { apiRequest } from '@/api/client';
import type { Profile, TokenPair } from '@/api/types';
import { deviceTimeZone } from '@/lib/dates';

import { endSession, startSession } from './session';

export interface Credentials {
  email: string;
  password: string;
}

export interface Registration extends Credentials {
  display_name: string;
}

export function useLogin() {
  const db = useSQLiteContext();
  return useMutation({
    mutationFn: async (credentials: Credentials) => {
      const tokens = await apiRequest<TokenPair>('/auth/login/', {
        method: 'POST',
        body: credentials,
        authenticated: false,
      });
      await startSession(db, tokens);
    },
  });
}

export function useRegister() {
  const db = useSQLiteContext();
  return useMutation({
    mutationFn: async (registration: Registration) => {
      const { user, tokens } = await apiRequest<{ user: Profile; tokens: TokenPair }>(
        '/auth/register/',
        {
          method: 'POST',
          body: { ...registration, timezone: deviceTimeZone() },
          authenticated: false,
        },
      );
      await startSession(db, tokens, user);
    },
  });
}

export function useLogout() {
  const db = useSQLiteContext();
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: () => endSession(db, queryClient) });
}
