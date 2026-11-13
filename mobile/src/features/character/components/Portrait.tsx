import { StyleSheet, View, type ViewStyle } from 'react-native';

import { portraitColors } from '@/constants/theme';

import type { PortraitLayers } from '../appearance';

interface PortraitProps {
  layers: PortraitLayers;
  /** Diameter in points. */
  size?: number;
  accessibilityLabel: string;
}

/**
 * Layered placeholder portrait built from plain Views (no art assets yet): class-colored
 * backdrop, outfit, head, hair, eyes and an accessory. Each layer maps to one appearance
 * feature, so drawn art can later replace a layer without changing the stored choices.
 */
export function Portrait({ layers, size = 120, accessibilityLabel }: PortraitProps) {
  const head = size * 0.4;
  const headTop = size * 0.2;
  const headLeft = (size - head) / 2;
  const eye = Math.max(3, size * 0.05);
  const eyeTop = headTop + head * 0.48;
  const hooded = layers.accessory === 'hood';

  const at = (style: ViewStyle): ViewStyle => ({ position: 'absolute', ...style });
  const centered = (width: number, style: ViewStyle): ViewStyle =>
    at({ width, left: (size - width) / 2, ...style });

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.frame,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: layers.backgroundColor,
        },
      ]}
    >
      <View style={[StyleSheet.absoluteFill, styles.tint]} />

      {hooded ? (
        <View
          style={centered(head * 1.4, {
            top: headTop - head * 0.22,
            height: head * 1.5,
            borderTopLeftRadius: head,
            borderTopRightRadius: head,
            backgroundColor: layers.outfitColor,
          })}
        />
      ) : null}
      {!hooded && layers.hairstyle === 'long' ? (
        <View
          style={centered(head * 1.2, {
            top: headTop - head * 0.05,
            height: head * 1.15,
            borderRadius: head * 0.45,
            backgroundColor: layers.hairColor,
          })}
        />
      ) : null}

      <View
        style={centered(size * (layers.build === 'broad' ? 0.8 : 0.62), {
          bottom: 0,
          height: size * 0.34,
          borderTopLeftRadius: size * 0.3,
          borderTopRightRadius: size * 0.3,
          backgroundColor: layers.outfitColor,
        })}
      />
      <View
        style={at({
          top: headTop,
          left: headLeft,
          width: head,
          height: head,
          borderRadius: head / 2,
          backgroundColor: layers.skinColor,
        })}
      />

      {hooded ? null : <Hair layers={layers} head={head} headTop={headTop} centered={centered} />}

      {[-1, 1].map((side) => (
        <View
          key={side}
          style={at({
            top: eyeTop,
            left: size / 2 + side * head * 0.2 - eye / 2,
            width: eye,
            height: eye,
            borderRadius: eye / 2,
            backgroundColor: layers.eyeColor,
          })}
        />
      ))}

      <Accessory
        accessory={layers.accessory}
        size={size}
        head={head}
        headTop={headTop}
        eyeTop={eyeTop}
        eye={eye}
        at={at}
      />
    </View>
  );
}

interface HairProps {
  layers: PortraitLayers;
  head: number;
  headTop: number;
  centered: (width: number, style: ViewStyle) => ViewStyle;
}

function Hair({ layers, head, headTop, centered }: HairProps) {
  const color = layers.hairColor;
  const cap = (width: number, height: number) =>
    centered(width, {
      top: headTop - head * 0.06,
      height,
      borderTopLeftRadius: width / 2,
      borderTopRightRadius: width / 2,
      backgroundColor: color,
    });
  switch (layers.hairstyle) {
    case 'bald':
      return null;
    case 'mohawk':
      return (
        <View
          style={centered(head * 0.22, {
            top: headTop - head * 0.2,
            height: head * 0.5,
            borderRadius: head * 0.11,
            backgroundColor: color,
          })}
        />
      );
    case 'curly':
      return <View style={[cap(head * 1.14, head * 0.5), { borderRadius: head * 0.3 }]} />;
    case 'ponytail':
      return (
        <>
          <View style={cap(head * 1.02, head * 0.42)} />
          <View
            style={centered(head * 0.3, {
              top: headTop + head * 0.05,
              height: head * 0.3,
              borderRadius: head * 0.15,
              backgroundColor: color,
              transform: [{ translateX: head * 0.62 }],
            })}
          />
        </>
      );
    default:
      // 'short', 'long' (whose back layer is drawn behind the head) and unknown styles.
      return <View style={cap(head * 1.04, head * 0.42)} />;
  }
}

interface AccessoryProps {
  accessory: string;
  size: number;
  head: number;
  headTop: number;
  eyeTop: number;
  eye: number;
  at: (style: ViewStyle) => ViewStyle;
}

function Accessory({ accessory, size, head, headTop, eyeTop, eye, at }: AccessoryProps) {
  switch (accessory) {
    case 'glasses': {
      const lens = eye * 3;
      return (
        <>
          {[-1, 1].map((side) => (
            <View
              key={side}
              style={at({
                top: eyeTop + eye / 2 - lens / 2,
                left: size / 2 + side * head * 0.2 - lens / 2,
                width: lens,
                height: lens,
                borderRadius: lens / 2,
                borderWidth: Math.max(1.5, size * 0.015),
                borderColor: portraitColors.glassesFrame,
              })}
            />
          ))}
        </>
      );
    }
    case 'earring':
      return (
        <View
          style={at({
            top: headTop + head * 0.7,
            left: size / 2 + head * 0.47,
            width: eye * 1.3,
            height: eye * 1.3,
            borderRadius: eye,
            backgroundColor: portraitColors.earring,
          })}
        />
      );
    case 'scar':
      return (
        <View
          style={at({
            top: eyeTop - eye,
            left: size / 2 - head * 0.3,
            width: Math.max(2, size * 0.02),
            height: head * 0.35,
            backgroundColor: portraitColors.scar,
            transform: [{ rotate: '25deg' }],
          })}
        />
      );
    default:
      // 'none', 'hood' (drawn behind the head) and unknown accessories.
      return null;
  }
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden' },
  tint: { backgroundColor: portraitColors.backdropTint, opacity: 0.6 },
});
