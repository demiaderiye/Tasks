import { memo, useMemo } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import {
  CHARACTER_REGIONS,
  renderedLayers,
  type CharacterLook,
  type CharacterRegion,
} from '../appearance';
import { CHARACTER_CANVAS, type CanvasRegion } from '../assets/generatedAssetRegistry';

export { CHARACTER_REGIONS, type CharacterRegion };

interface CharacterRendererProps {
  /** A saved appearance, or one with equipment applied (appearance.withEquipment). */
  appearance: CharacterLook;
  /** Rendered height in points; the width follows the region's aspect ratio. */
  size: number;
  /** A named framing, or any part of the canvas (e.g. an item thumbnail). */
  region?: CharacterRegion | CanvasRegion;
  /** Omit for decorative uses (thumbnails inside a labelled button). */
  accessibilityLabel?: string;
}

/**
 * The one character renderer (creation, editing, Hero page, thumbnails). Every layer
 * shares the art canvas, so all layers are drawn in one canvas-sized box, scaled as a
 * whole: layers can never drift apart at any size. A region is shown by offsetting that
 * box inside a clipping frame, never by scaling individual images. Multipart equipment
 * (capes behind the body, left + right pauldrons, ...) is just more images at the
 * positions the registry gives them, so new outfit sets need no change here.
 */
export const CharacterRenderer = memo(function CharacterRenderer({
  appearance,
  size,
  region = 'full',
  accessibilityLabel,
}: CharacterRendererProps) {
  const frame = typeof region === 'string' ? CHARACTER_REGIONS[region] : region;
  const scale = size / frame.height;
  const layers = useMemo(() => renderedLayers(appearance), [appearance]);
  // Explicit size on every layer: an Image left to stretch to its parent can render at
  // the asset's intrinsic size instead, which breaks the shared alignment.
  const canvas = {
    width: CHARACTER_CANVAS.width * scale,
    height: CHARACTER_CANVAS.height * scale,
  };

  return (
    <View
      accessible={accessibilityLabel !== undefined}
      accessibilityRole={accessibilityLabel !== undefined ? 'image' : undefined}
      accessibilityLabel={accessibilityLabel}
      style={[styles.frame, { width: frame.width * scale, height: size }]}
    >
      <View
        testID="character-canvas"
        style={[styles.layer, { left: -frame.x * scale, top: -frame.y * scale, ...canvas }]}
      >
        {layers.map(({ key, layer, source }) => (
          <Image
            key={key}
            testID={`character-layer-${layer}`}
            source={source}
            // The box has the art's exact aspect ratio, so this never distorts.
            resizeMode="contain"
            style={[styles.layer, styles.origin, canvas]}
          />
        ))}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  frame: { overflow: 'hidden' },
  layer: { position: 'absolute' },
  origin: { left: 0, top: 0 },
});
