import { useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/Button';
import { colors, fontSizes, spacing } from '@/constants/theme';

import type { CharacterLook } from '../appearance';
import { CHARACTER_CANVAS } from '../assets/generatedAssetRegistry';
import { CharacterRenderer } from './CharacterRenderer';

interface CharacterViewerProps {
  visible: boolean;
  look: CharacterLook;
  caption: string;
  onClose: () => void;
}

/** Room kept for the caption and buttons around the character (pt). */
const CHROME_HEIGHT = 160;
const ZOOM = 2;

/**
 * Full-screen view of the character, drawn by the shared renderer as large as the screen
 * allows (aspect ratio kept). Zoom doubles it inside a scroll view for panning: pinch
 * gestures would need a gesture library the app does not otherwise use. Android back
 * closes it (`onRequestClose`); nothing about the equipment changes.
 */
export function CharacterViewer({ visible, look, caption, onClose }: CharacterViewerProps) {
  const { width, height } = useWindowDimensions();
  const [zoomed, setZoomed] = useState(false);
  const fitted = Math.min(
    height - CHROME_HEIGHT,
    (width - 2 * spacing.lg) * (CHARACTER_CANVAS.height / CHARACTER_CANVAS.width),
  );
  const size = zoomed ? fitted * ZOOM : fitted;
  const close = () => {
    setZoomed(false);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={close} statusBarTranslucent>
      <SafeAreaView style={styles.screen} testID="character-viewer">
        <Text style={styles.caption}>{caption}</Text>
        <ScrollView contentContainerStyle={styles.center}>
          <ScrollView horizontal contentContainerStyle={styles.center}>
            <CharacterRenderer appearance={look} size={size} accessibilityLabel={caption} />
          </ScrollView>
        </ScrollView>
        <View style={styles.actions}>
          <View style={styles.action}>
            <Button
              label={zoomed ? 'Zoom out' : 'Zoom in'}
              variant="secondary"
              onPress={() => setZoomed(!zoomed)}
            />
          </View>
          <View style={styles.action}>
            <Button label="Close" onPress={close} />
          </View>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.overlay, padding: spacing.lg, gap: spacing.md },
  caption: { color: colors.onOverlay, fontSize: fontSizes.lg, textAlign: 'center' },
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', gap: spacing.sm },
  action: { flex: 1 },
});
