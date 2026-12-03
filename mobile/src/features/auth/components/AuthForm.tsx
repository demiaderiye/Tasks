import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, type DefaultValues, type FieldValues, type Path } from 'react-hook-form';
import { Text, View } from 'react-native';
import type { z } from 'zod';

import { ApiError, userFacingMessage } from '@/api/errors';
import { Button } from '@/components/Button';
import { FormTextField } from '@/components/FormTextField';
import { spacing } from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';

export interface AuthField<Values> {
  name: Path<Values>;
  label: string;
  secure?: boolean;
  keyboardType?: 'email-address' | 'default';
}

interface AuthFormProps<Values extends FieldValues> {
  schema: z.ZodType<Values, Values>;
  defaultValues: DefaultValues<Values>;
  fields: AuthField<Values>[];
  submitLabel: string;
  onSubmit: (values: Values) => Promise<void>;
}

/** Shared by login and registration: validation, submit state and server errors. */
export function AuthForm<Values extends FieldValues>({
  schema,
  defaultValues,
  fields,
  submitLabel,
  onSubmit,
}: AuthFormProps<Values>) {
  const styles = useStyles();
  const { control, handleSubmit, setError, formState } = useForm<Values>({
    defaultValues,
    resolver: zodResolver(schema),
  });

  const submit = handleSubmit(async (values) => {
    try {
      await onSubmit(values);
    } catch (error) {
      const fieldErrors = error instanceof ApiError ? error.fieldErrors() : {};
      for (const field of fields) {
        const message = fieldErrors[field.name];
        if (message) setError(field.name, { message });
      }
      setError('root', { message: userFacingMessage(error) });
    }
  });

  return (
    <View style={styles.form}>
      {fields.map((field) => (
        <FormTextField
          key={field.name}
          control={control}
          name={field.name}
          label={field.label}
          secureTextEntry={field.secure}
          keyboardType={field.keyboardType}
          autoCapitalize="none"
          autoCorrect={false}
        />
      ))}
      {formState.errors.root?.message ? (
        <Text style={styles.error} accessibilityRole="alert">
          {formState.errors.root.message}
        </Text>
      ) : null}
      <Button label={submitLabel} loading={formState.isSubmitting} onPress={submit} />
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  form: { gap: spacing.lg },
  error: { color: colors.danger },
}));
