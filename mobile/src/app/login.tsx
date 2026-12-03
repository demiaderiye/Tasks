import { Link } from 'expo-router';
import { Text } from 'react-native';
import { z } from 'zod';

import { Screen } from '@/components/Screen';
import { fontWeights, spacing, typography } from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';
import { AuthForm } from '@/features/auth/components/AuthForm';
import { useLogin } from '@/features/auth/hooks';

const loginSchema = z.object({
  email: z.email('Enter a valid email.'),
  password: z.string().min(1, 'Enter your password.'),
});

export default function LoginScreen() {
  const styles = useStyles();
  const login = useLogin();
  return (
    <Screen edges={['top', 'bottom']}>
      <Text style={styles.title}>Task App</Text>
      <Text style={styles.subtitle}>Sign in to plan and finish your tasks.</Text>
      <AuthForm
        schema={loginSchema}
        defaultValues={{ email: '', password: '' }}
        fields={[
          { name: 'email', label: 'Email', keyboardType: 'email-address' },
          { name: 'password', label: 'Password', secure: true },
        ]}
        submitLabel="Sign in"
        onSubmit={(values) => login.mutateAsync(values)}
      />
      <Link href="/register" style={styles.link}>
        New here? Create an account
      </Link>
    </Screen>
  );
}

const useStyles = createThemedStyles((colors) => ({
  title: { ...typography.title, color: colors.text, marginTop: spacing.xl },
  subtitle: { color: colors.textMuted, marginBottom: spacing.lg },
  link: {
    color: colors.primary,
    fontWeight: fontWeights.semibold,
    textAlign: 'center',
    padding: spacing.md,
  },
}));
