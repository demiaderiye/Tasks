import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setAuthFailureHandler } from '@/api/client';
import { ApiError } from '@/api/errors';
import { LoadingState } from '@/components/StatusViews';
import { colors } from '@/constants/theme';
import { expireSession } from '@/features/auth/session';
import { useSessionStore } from '@/features/auth/sessionStore';
import { configureNotificationPresentation } from '@/features/reminders/reminderScheduler';
import { useReminderScheduler } from '@/features/reminders/useReminderScheduler';
import { useSyncCoordinator } from '@/features/sync/useSyncCoordinator';
import { DATABASE_NAME, migrateDatabase } from '@/storage/database';

configureNotificationPresentation();

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Most queries read local SQLite and must run offline; remote queries handle
        // their own offline fallback.
        networkMode: 'always',
        retry: (failureCount, error) =>
          !(error instanceof ApiError && error.status < 500) && failureCount < 2,
      },
      mutations: { networkMode: 'always' },
    },
  });
}

export default function RootLayout() {
  const [queryClient] = useState(createQueryClient);
  return (
    <SafeAreaProvider>
      <SQLiteProvider databaseName={DATABASE_NAME} onInit={migrateDatabase}>
        <QueryClientProvider client={queryClient}>
          <StatusBar style="dark" />
          <SessionNavigator />
        </QueryClientProvider>
      </SQLiteProvider>
    </SafeAreaProvider>
  );
}

function SessionNavigator() {
  const status = useSessionStore((state) => state.status);
  const queryClient = useQueryClient();

  useEffect(() => {
    setAuthFailureHandler(() => void expireSession(queryClient));
    void useSessionStore.getState().restore();
  }, [queryClient]);

  if (status === 'restoring') return <LoadingState />;

  return (
    <>
      {status === 'signedIn' ? <SyncCoordinator /> : null}
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.background },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Protected guard={status === 'signedIn'}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="tasks/new" options={{ title: 'New task', presentation: 'modal' }} />
          <Stack.Screen name="tasks/[id]/index" options={{ title: 'Task' }} />
          <Stack.Screen name="tasks/[id]/edit" options={{ title: 'Edit task' }} />
          <Stack.Screen name="categories" options={{ title: 'Categories' }} />
          <Stack.Screen name="character/allocate" options={{ title: 'Allocate points' }} />
          <Stack.Screen name="character/rewards" options={{ title: 'Reward history' }} />
          <Stack.Screen name="character/skills" options={{ title: 'Skills' }} />
          <Stack.Screen name="character/inventory" options={{ title: 'Inventory' }} />
          <Stack.Screen name="character/chests" options={{ title: 'Chests' }} />
          <Stack.Screen name="character/appearance" options={{ title: 'Appearance' }} />
        </Stack.Protected>
        <Stack.Protected guard={status === 'signedOut'}>
          <Stack.Screen name="login" options={{ headerShown: false }} />
          <Stack.Screen name="register" options={{ title: 'Create account' }} />
        </Stack.Protected>
      </Stack>
    </>
  );
}

function SyncCoordinator() {
  useSyncCoordinator();
  useReminderScheduler();
  return null;
}
