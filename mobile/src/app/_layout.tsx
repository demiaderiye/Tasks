import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Stack, ThemeProvider } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setAuthFailureHandler } from '@/api/client';
import { ApiError } from '@/api/errors';
import { LoadingState } from '@/components/StatusViews';
import { NAVIGATION_THEMES } from '@/features/appearance/navigationTheme';
import { useActiveColorScheme, useColors } from '@/features/appearance/theme';
import { applyThemePreference, loadThemePreference } from '@/features/appearance/themePreference';
import { expireSession } from '@/features/auth/session';
import { useSessionStore } from '@/features/auth/sessionStore';
import { configureNotificationPresentation } from '@/features/reminders/reminderScheduler';
import { useReminderScheduler } from '@/features/reminders/useReminderScheduler';
import { useSyncCoordinator } from '@/features/sync/useSyncCoordinator';
import { DATABASE_NAME, migrateDatabase } from '@/storage/database';

configureNotificationPresentation();
// Before the first render, so the stored theme is used from the first frame.
applyThemePreference(loadThemePreference());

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
  const scheme = useActiveColorScheme();
  return (
    <SafeAreaProvider>
      <SQLiteProvider databaseName={DATABASE_NAME} onInit={migrateDatabase}>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider value={NAVIGATION_THEMES[scheme]}>
            <StatusBar style="auto" />
            <SessionNavigator />
          </ThemeProvider>
        </QueryClientProvider>
      </SQLiteProvider>
    </SafeAreaProvider>
  );
}

function SessionNavigator() {
  const status = useSessionStore((state) => state.status);
  const queryClient = useQueryClient();
  const colors = useColors();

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
