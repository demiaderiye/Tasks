import { useController, type Control, type FieldPath, type FieldValues } from 'react-hook-form';

import { TextField, type TextFieldProps } from './TextField';

interface FormTextFieldProps<Values extends FieldValues> extends Omit<
  TextFieldProps,
  'value' | 'onChangeText' | 'error'
> {
  control: Control<Values>;
  name: FieldPath<Values>;
}

/** TextField bound to react-hook-form, so forms do not repeat Controller wiring. */
export function FormTextField<Values extends FieldValues>({
  control,
  name,
  ...fieldProps
}: FormTextFieldProps<Values>) {
  const { field, fieldState } = useController({ control, name });
  return (
    <TextField
      {...fieldProps}
      value={String(field.value ?? '')}
      onChangeText={field.onChange}
      onBlur={field.onBlur}
      error={fieldState.error?.message}
    />
  );
}
