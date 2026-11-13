import { z } from 'zod';

import { Screen } from '@/components/Screen';
import { AuthForm } from '@/features/auth/components/AuthForm';
import { useRegister } from '@/features/auth/hooks';

// Length only: the server applies Django's full password validators and its messages
// are shown on the password field.
const registerSchema = z.object({
  display_name: z.string().max(80),
  email: z.email('Enter a valid email.'),
  password: z.string().min(8, 'Use at least 8 characters.'),
});

export default function RegisterScreen() {
  const register = useRegister();
  return (
    <Screen>
      <AuthForm
        schema={registerSchema}
        defaultValues={{ display_name: '', email: '', password: '' }}
        fields={[
          { name: 'display_name', label: 'Display name' },
          { name: 'email', label: 'Email', keyboardType: 'email-address' },
          { name: 'password', label: 'Password', secure: true },
        ]}
        submitLabel="Create account"
        onSubmit={(values) => register.mutateAsync(values)}
      />
    </Screen>
  );
}
