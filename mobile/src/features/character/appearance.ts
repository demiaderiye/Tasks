/**
 * Appearance choices -> portrait layers. The server validates and stores the choices
 * (versioned, see `Catalog.appearance_version`); the client only previews and renders them.
 */
import type { Appearance, AppearanceFeature, Catalog } from '@/api/types';
import { portraitColors } from '@/constants/theme';

/** Outfit option that takes the class theme color instead of a fixed one. */
const CLASS_OUTFIT = 'class';

export interface PortraitLayers {
  build: string;
  skinColor: string;
  hairstyle: string;
  hairColor: string;
  eyeColor: string;
  outfitColor: string;
  accessory: string;
  backgroundColor: string;
}

/** Every feature at its catalog default (the starting point of the editor). */
export function defaultAppearance(features: readonly AppearanceFeature[]): Appearance {
  return Object.fromEntries(features.map((feature) => [feature.key, feature.default]));
}

/** Known option for `feature`, falling back to its default for missing or unknown keys. */
function chosenOption(feature: AppearanceFeature | undefined, appearance: Appearance) {
  if (!feature) return undefined;
  const choice = appearance[feature.key];
  return (
    feature.options.find((option) => option.key === choice) ??
    feature.options.find((option) => option.key === feature.default)
  );
}

export function resolvePortrait(
  appearance: Appearance,
  features: readonly AppearanceFeature[],
  classColor: string,
): PortraitLayers {
  const byKey = new Map(features.map((feature) => [feature.key, feature]));
  const option = (key: string) => chosenOption(byKey.get(key), appearance);
  const color = (key: string) => option(key)?.color ?? portraitColors.fallback;
  const outfit = option('outfit');
  return {
    build: option('build')?.key ?? 'slim',
    skinColor: color('skin_tone'),
    hairstyle: option('hairstyle')?.key ?? 'short',
    hairColor: color('hair_color'),
    eyeColor: color('eye_color'),
    outfitColor:
      outfit === undefined || outfit.key === CLASS_OUTFIT
        ? classColor
        : (outfit.color ?? classColor),
    accessory: option('accessory')?.key ?? 'none',
    backgroundColor: classColor,
  };
}

/** Screen-reader description, e.g. "Slim, Sand skin tone, Short hairstyle, ...". */
export function describeAppearance(
  appearance: Appearance,
  features: readonly AppearanceFeature[],
): string {
  return features
    .map((feature) => {
      const option = chosenOption(feature, appearance);
      return option ? `${option.name} ${feature.name.toLowerCase()}` : null;
    })
    .filter((part): part is string => part !== null)
    .join(', ');
}

export interface PortraitModel {
  layers: PortraitLayers;
  label: string;
}

/** Everything the Portrait component needs for a hero of `classKey`. */
export function portraitModel(
  appearance: Appearance,
  catalog: Pick<Catalog, 'appearance' | 'classes'>,
  classKey: string,
): PortraitModel {
  const classColor =
    catalog.classes.find((definition) => definition.key === classKey)?.theme_color ??
    portraitColors.fallback;
  return {
    layers: resolvePortrait(appearance, catalog.appearance, classColor),
    label: `Portrait: ${describeAppearance(appearance, catalog.appearance)}`,
  };
}
