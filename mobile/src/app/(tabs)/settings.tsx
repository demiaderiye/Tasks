import { router } from 'expo-router';
import { useState } from 'react';
import { Switch, Text, View } from 'react-native';

import { userFacingMessage } from '@/api/errors';
import type { Profile } from '@/api/types';
import { Button } from '@/components/Button';
import { confirmAction } from '@/components/confirmAction';
import { ErrorMessage, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { fontWeights, spacing, typography } from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';
import { ThemePreferencePicker } from '@/features/appearance/ThemePreferencePicker';
import { useLogout } from '@/features/auth/hooks';
import { requestReminderPermission } from '@/features/reminders/reminderScheduler';
import { useProfile, useUpdateProfile } from '@/features/settings/hooks';
import { syncNow, useSyncStore } from '@/features/sync/syncStore';
import { deviceTimeZone, isValidTimeZone } from '@/lib/dates';

export default function SettingsScreen() {
  const profile = useProfile();
  if (profile.isLoading) return <LoadingState />;
  if (!profile.data)
    return <ErrorMessage error={profile.error} onRetry={() => void profile.refetch()} />;
  // Keyed so the editable fields re-initialize from server data after a save.
  return <SettingsForm key={profile.data.settings.timezone} profile={profile.data} />;
}

function SettingsForm({ profile }: { profile: Profile }) {
  const styles = useStyles();
  const updateProfile = useUpdateProfile();
  const logout = useLogout();
  const { pendingCount, lastSyncedAt, isSyncing } = useSyncStore();
  const [displayName, setDisplayName] = useState(profile.display_name);
  const [timeZone, setTimeZone] = useState(profile.settings.timezone);

  const timeZoneError = isValidTimeZone(timeZone)
    ? undefined
    : 'Use an IANA name, e.g. Europe/Berlin.';

  const save = () =>
    updateProfile.mutate({ display_name: displayName.trim(), settings: { timezone: timeZone } });

  const signOut = async () => {
    const message =
      pendingCount > 0
        ? `${pendingCount} change(s) have not synced yet and will be lost.`
        : 'You can sign back in at any time.';
    if (
      await confirmAction({
        title: 'Sign out?',
        message,
        confirmLabel: 'Sign out',
        destructive: true,
      })
    ) {
      logout.mutate();
    }
  };

  return (
    <Screen>
      <Text style={styles.heading}>Profile</Text>
      <Text style={styles.muted}>{profile.email}</Text>
      <TextField label="Display name" value={displayName} onChangeText={setDisplayName} />
      <TextField
        label="Timezone"
        value={timeZone}
        onChangeText={setTimeZone}
        autoCapitalize="none"
        autoCorrect={false}
        error={timeZoneError}
      />
      <Button
        label={`Use device timezone (${deviceTimeZone()})`}
        variant="secondary"
        onPress={() => setTimeZone(deviceTimeZone())}
      />
      <View style={styles.row}>
        <Text style={styles.label}>Notifications</Text>
        <Switch
          accessibilityLabel="Notifications"
          value={profile.settings.notifications_enabled}
          onValueChange={(enabled) => {
            updateProfile.mutate({ settings: { notifications_enabled: enabled } });
            if (enabled) void requestReminderPermission();
          }}
        />
      </View>
      {updateProfile.error ? (
        <Text style={styles.error}>{userFacingMessage(updateProfile.error)}</Text>
      ) : null}
      <Button
        label="Save profile"
        loading={updateProfile.isPending}
        disabled={timeZoneError !== undefined}
        onPress={save}
      />

      <Text style={styles.heading}>Appearance</Text>
      <ThemePreferencePicker />

      <Text style={styles.heading}>Organize</Text>
      <Button
        label="Manage categories"
        variant="secondary"
        onPress={() => router.push('/categories')}
      />

      <Text style={styles.heading}>Sync</Text>
      <Text style={styles.muted}>
        {pendingCount} pending change(s). Last synced:{' '}
        {lastSyncedAt ? new Date(lastSyncedAt).toLocaleString() : 'never'}
      </Text>
      <Button
        label="Sync now"
        variant="secondary"
        loading={isSyncing}
        onPress={() => void syncNow()}
      />

      <Button label="Sign out" variant="danger" loading={logout.isPending} onPress={signOut} />
    </Screen>
  );
}

const useStyles = createThemedStyles((colors) => ({
  heading: { ...typography.heading, color: colors.text, marginTop: spacing.md },
  muted: { color: colors.textMuted },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { color: colors.text, fontWeight: fontWeights.semibold },
  error: { color: colors.danger },
}));
