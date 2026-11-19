/**
 * Character appearance: which bundled art fills each layer, plus one shared hair color.
 *
 * The server validates and stores the same choices (backend/apps/progression/appearance.py)
 * against a manifest generated from the same art (scripts/generate-character-assets.mjs),
 * so the app renders any saved look from bundled images, offline included. Everything here
 * is pure: no I/O, no React.
 */
import type { ImageSourcePropType } from 'react-native';

import type { Appearance as RawAppearance } from '@/api/types';

import {
  BODY_FIGURES,
  BODYSUIT_DRESSES,
  CLOTHING_LAYERS,
  DEFAULT_APPEARANCE,
  DEFAULT_FIGURE,
  EQUIPMENT_PIECES,
  HAIR_COLORS,
  HAIR_LAYERS,
  HAIR_LAYER_SOURCES,
  LAYER_ORDER,
  PLAIN_LAYER_SOURCES,
  RENDER_ORDER,
  REQUIRED_LAYERS,
  CHARACTER_CANVAS,
  type AppearanceLayer,
  type CanvasRegion,
  type CharacterAppearance,
  type EquipmentLayer,
  type Figure,
  type HairColor,
  type HairLayer,
  type RenderLayer,
} from './assets/generatedAssetRegistry';

export type { AppearanceLayer, CharacterAppearance, HairColor };
export { DEFAULT_APPEARANCE, HAIR_COLORS, LAYER_ORDER, REQUIRED_LAYERS };

/**
 * What is drawn: the saved base appearance plus equipment. Clothing layers may hold an
 * outfit piece instead of a base option; equipment-only positions are empty unless an
 * equipped item fills them.
 */
export type CharacterLook = CharacterAppearance & Partial<Record<EquipmentLayer, string | null>>;

/** An item's art (server catalog `appearance`): position -> piece/option, or null to hide
 * a base clothing layer. */
export type ItemLook = Readonly<Record<string, string | null>>;

function isHairLayer(layer: RenderLayer): layer is HairLayer {
  return (HAIR_LAYERS as readonly RenderLayer[]).includes(layer);
}

function isAppearanceLayer(layer: RenderLayer): layer is AppearanceLayer {
  return (LAYER_ORDER as readonly RenderLayer[]).includes(layer);
}

function isRenderLayer(value: string): value is RenderLayer {
  return (RENDER_ORDER as readonly string[]).includes(value);
}

/**
 * Framings used across the app. Squares (except `full`) so option thumbnails line up;
 * measured on the art: the head spans about y 50-380, the face features y 255-375.
 */
export const CHARACTER_REGIONS = {
  full: { x: 0, y: 0, ...CHARACTER_CANVAS },
  bust: { x: 22, y: 30, width: 400, height: 400 },
  head: { x: 62, y: 50, width: 320, height: 320 },
  face: { x: 140, y: 205, width: 190, height: 190 },
  torso: { x: 72, y: 300, width: 300, height: 300 },
  legs: { x: 82, y: 400, width: 280, height: 280 },
  feet: { x: 112, y: 520, width: 220, height: 180 },
  outfit: { x: 47, y: 300, width: 350, height: 360 },
} as const satisfies Record<string, CanvasRegion>;

export type CharacterRegion = keyof typeof CHARACTER_REGIONS;

/** The garment cut the body wears (figure-fitted pieces come in two cuts). */
export function figureOf(body: string | null): Figure {
  return (body !== null ? BODY_FIGURES[body] : undefined) ?? DEFAULT_FIGURE;
}

function isHairColor(value: unknown): value is HairColor {
  return (HAIR_COLORS as readonly unknown[]).includes(value);
}

/** Option keys of a layer, in the art's numeric order. */
export function layerOptions(layer: AppearanceLayer): string[] {
  return Object.keys(isHairLayer(layer) ? HAIR_LAYER_SOURCES[layer] : PLAIN_LAYER_SOURCES[layer]);
}

function hasOption(layer: AppearanceLayer, option: string): boolean {
  return layerOptions(layer).includes(option);
}

/** An outfit piece drawn at this position (pieces are tied to one position). */
function pieceAt(layer: RenderLayer, option: string) {
  const piece = EQUIPMENT_PIECES[option];
  return piece?.layer === layer ? piece : undefined;
}

/** The images for one choice; empty when the art has no such option (e.g. stale cache). */
function sourcesOf(
  layer: RenderLayer,
  option: string,
  hairColor: HairColor,
  figure: Figure,
): readonly ImageSourcePropType[] {
  const piece = pieceAt(layer, option);
  if (piece) return piece.images[figure];
  if (!isAppearanceLayer(layer)) return [];
  const source = isHairLayer(layer)
    ? HAIR_LAYER_SOURCES[layer][option]?.[hairColor]
    : PLAIN_LAYER_SOURCES[layer][option];
  return source === undefined ? [] : [source];
}

export interface RenderedLayer {
  /** Unique per image (a piece can draw several images at one position). */
  key: string;
  layer: RenderLayer;
  source: ImageSourcePropType;
}

/** The images to stack, bottom to top (empty layers are skipped). */
export function renderedLayers(look: CharacterLook): RenderedLayer[] {
  const figure = figureOf(look.body);
  return RENDER_ORDER.flatMap((layer) => {
    const option = look[layer];
    if (option === null || option === undefined) return [];
    return sourcesOf(layer, option, look.hair_color, figure).map((source, index) => ({
      key: `${layer}-${index}`,
      layer,
      source,
    }));
  });
}

// --- Compatibility (mirrors appearance.py: a dress replaces the top, and the bottom
// unless it is a bodysuit) ------------------------------------------------------------------

/** Layers that clash with the current dress. */
export function dressConflicts(appearance: CharacterAppearance): AppearanceLayer[] {
  const dress = appearance.dress;
  if (dress === null) return [];
  const replacesBottom = !BODYSUIT_DRESSES.has(dress);
  return [
    ...(appearance.top !== null ? (['top'] as const) : []),
    ...(replacesBottom && appearance.bottom !== null ? (['bottom'] as const) : []),
  ];
}

/**
 * Choose one option for a layer (null removes it). The newest choice wins a clash:
 * picking a dress takes off what it replaces; picking a top or bottom takes off the dress.
 */
export function applyLayerChoice(
  appearance: CharacterAppearance,
  layer: AppearanceLayer,
  option: string | null,
): CharacterAppearance {
  const next = { ...appearance, [layer]: option };
  const conflicts = dressConflicts(next);
  if (conflicts.length === 0) return next;
  if (layer === 'dress') {
    return { ...next, ...Object.fromEntries(conflicts.map((conflict) => [conflict, null])) };
  }
  return { ...next, dress: null };
}

export function applyHairColor(
  appearance: CharacterAppearance,
  hairColor: HairColor,
): CharacterAppearance {
  return { ...appearance, hair_color: hairColor };
}

/**
 * A server or cached appearance made safe to render. Unknown or missing choices (an
 * outdated cache, art removed in a newer release) fall back to the default look, and a
 * clashing dress is dropped, so rendering never fails.
 */
export function sanitizeAppearance(raw: RawAppearance | null | undefined): CharacterAppearance {
  const sanitized = LAYER_ORDER.reduce<CharacterAppearance>(
    (appearance, layer) => ({ ...appearance, [layer]: sanitizedChoice(layer, raw?.[layer]) }),
    {
      ...DEFAULT_APPEARANCE,
      hair_color: isHairColor(raw?.hair_color) ? raw.hair_color : DEFAULT_APPEARANCE.hair_color,
    },
  );
  return dressConflicts(sanitized).length === 0 ? sanitized : { ...sanitized, dress: null };
}

function sanitizedChoice(layer: AppearanceLayer, value: unknown): string | null {
  if (value === null && !REQUIRED_LAYERS.has(layer)) return null;
  return typeof value === 'string' && hasOption(layer, value) ? value : DEFAULT_APPEARANCE[layer];
}

/**
 * The look with equipped items on (catalog `appearance` of each item). Items fill
 * positions with their art and may hide base clothing (null). Hides apply first, so
 * one item hiding a base layer never removes another item's art at that position. The
 * saved appearance is untouched: unequipping simply stops applying the item.
 * Overrides this release cannot draw (unknown position or art) are ignored, not trusted.
 */
export function withEquipment(
  appearance: CharacterAppearance,
  itemLooks: readonly ItemLook[],
): CharacterLook {
  const overrides = itemLooks.flatMap((look) => Object.entries(look));
  const hides = overrides.filter(([, option]) => option === null);
  const fills = overrides.filter(([, option]) => option !== null);
  return [...hides, ...fills].reduce<CharacterLook>(
    (look, [layer, option]) =>
      isRenderLayer(layer) && canOverride(layer, option) ? putOn(look, layer, option) : look,
    appearance,
  );
}

function canOverride(layer: RenderLayer, option: string | null): boolean {
  if (option === null) return isAppearanceLayer(layer) && CLOTHING_LAYERS.has(layer);
  return (
    pieceAt(layer, option) !== undefined || (isAppearanceLayer(layer) && hasOption(layer, option))
  );
}

function putOn(look: CharacterLook, layer: RenderLayer, option: string | null): CharacterLook {
  // Clothing goes through the dress rules: a top or bottom takes off a clashing dress.
  if (!isAppearanceLayer(layer)) return { ...look, [layer]: option };
  return { ...look, ...applyLayerChoice(look, layer, option) };
}

/** True when both looks choose the same art for every layer and the same hair color. */
export function sameAppearance(a: CharacterAppearance, b: CharacterAppearance): boolean {
  return a.hair_color === b.hair_color && LAYER_ORDER.every((layer) => a[layer] === b[layer]);
}

// --- Item thumbnails ----------------------------------------------------------------------

/** Framing for base clothing options an item may show (only outfit pieces are measured). */
const CLOTHING_FRAMES: Partial<Record<AppearanceLayer, CharacterRegion>> = {
  shoes: 'feet',
  bottom: 'legs',
  top: 'torso',
  dress: 'outfit',
  gloves: 'torso',
};

/** Nothing drawn: thumbnails show an item's art on its own. */
const NO_BODY = Object.fromEntries([
  ['hair_color', DEFAULT_APPEARANCE.hair_color],
  ...LAYER_ORDER.map((layer) => [layer, null]),
]) as CharacterAppearance;

const THUMBNAIL_PADDING = 1.2;
const THUMBNAIL_MIN_SIZE = 80;

export interface ItemThumbnail {
  look: CharacterLook;
  /** Square part of the canvas around all of the item's art. */
  region: CanvasRegion;
}

/**
 * An item's own art for an inventory tile: every piece it draws (both pauldrons, a
 * cape's back and collar...) and nothing else, framed around the pieces' measured pixels.
 * Null when the item has no art this release can draw (the tile shows an icon instead).
 */
export function itemThumbnail(itemLook: ItemLook): ItemThumbnail | null {
  const boxes = Object.entries(itemLook).flatMap(([layer, option]) =>
    option !== null && isRenderLayer(layer) ? frameOf(layer, option) : [],
  );
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  const size = Math.max(
    THUMBNAIL_MIN_SIZE,
    Math.max(right - left, bottom - top) * THUMBNAIL_PADDING,
  );
  return {
    look: withEquipment(NO_BODY, [itemLook]),
    region: {
      x: (left + right - size) / 2,
      y: (top + bottom - size) / 2,
      width: size,
      height: size,
    },
  };
}

function frameOf(layer: RenderLayer, option: string): CanvasRegion[] {
  const piece = pieceAt(layer, option);
  if (piece) return [piece.bounds];
  const frame =
    isAppearanceLayer(layer) && hasOption(layer, option) ? CLOTHING_FRAMES[layer] : undefined;
  return frame ? [CHARACTER_REGIONS[frame]] : [];
}
