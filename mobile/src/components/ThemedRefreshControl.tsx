import { RefreshControl, type RefreshControlProps } from 'react-native';

import { useColors } from '@/features/appearance/theme';

/** Pull-to-refresh in theme colors (Android otherwise draws a white disc in dark mode). */
export function ThemedRefreshControl(props: RefreshControlProps) {
  const colors = useColors();
  return (
    <RefreshControl
      colors={[colors.primary]}
      progressBackgroundColor={colors.surface}
      tintColor={colors.primary}
      {...props}
    />
  );
}
