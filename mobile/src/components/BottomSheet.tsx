import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { borderWidths, radius, spacing, typography } from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';

import { Button } from './Button';

interface BottomSheetProps {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /**
   * The main button. By default "Done", closing the sheet (for sheets whose edits apply
   * as they are made). A sheet that confirms an edit passes its own label and action;
   * back and the backdrop still just close it.
   */
  doneLabel?: string;
  onDone?: () => void;
}

/**
 * A panel sliding up over the screen. Android's back button, the dimmed backdrop and Done
 * all close it; the caller keeps the state it edits, so nothing is lost on close.
 */
export function BottomSheet({
  visible,
  title,
  onClose,
  children,
  doneLabel = 'Done',
  onDone,
}: BottomSheetProps) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
      testID="bottom-sheet"
    >
      <View style={styles.container}>
        {/* Screen readers skip the backdrop: Done and the back gesture close the sheet. */}
        <Pressable
          style={[StyleSheet.absoluteFill, styles.backdrop]}
          onPress={onClose}
          accessible={false}
          importantForAccessibility="no"
          testID="bottom-sheet-backdrop"
        />
        <View
          style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]}
          accessibilityViewIsModal
        >
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          <Button label={doneLabel} onPress={onDone ?? onClose} />
        </View>
      </View>
    </Modal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { backgroundColor: colors.overlay },
  sheet: {
    // Leaves the top of the screen visible on small phones, so the sheet reads as a panel.
    maxHeight: '85%',
    backgroundColor: colors.background,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderTopWidth: borderWidths.thin,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    gap: spacing.md,
  },
  title: { ...typography.heading, color: colors.text },
  content: { gap: spacing.md },
}));
