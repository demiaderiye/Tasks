#!/usr/bin/env node
/**
 * Generates the character art registry (mobile) and validation manifest (backend) from
 * the art in mobile/assets/characters/, described by character-art.config.mjs. One scan
 * feeds both outputs, so the app and the server can never disagree about which art exists.
 *
 *   node scripts/generate-character-assets.mjs           write both outputs
 *   node scripts/generate-character-assets.mjs --check   fail if an output is out of date
 *   node scripts/generate-character-assets.mjs --root <dir> --json
 *                                                         print the scan as JSON (tests)
 *
 * Base set layout (audited 2026-11-13, docs/architecture.md §10):
 * - Hair layers (hair, hair_back, bangs, hair_bonus) keep colored art in a COLOR
 *   subfolder: "<style>.png" is color a, "<style>b.png".."<style>h.png" the others. The
 *   letters mean the same color in every hair folder.
 * - Clothing (top, bottom, dress, gloves, shoes) keeps finished colored garments in a
 *   color/colors/COLOR/COLORS subfolder. Their numbers do NOT match the uncolored
 *   top-level masters, so each colored file is its own option and the masters are unused.
 * - body/<n>.png are complete bodies (one shape, many skin tones), plus the named bodies
 *   listed in the config; the other named files in body/ (arm_left.png, full.png, ...)
 *   are recoloring masks and are unused.
 * - Face folders (PUPILS, EYELASHES, EYEBROWS, MOUTH, BEARD) hold <n>.png overlays.
 * Outfit sets are listed piece by piece in the config; an unlisted PNG is an error.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

import * as prettier from 'prettier';

import {
  BASE_SET_FOLDER,
  BODY_FIGURES,
  BODYSUIT_DRESSES,
  DEFAULT_APPEARANCE,
  DEFAULT_FIGURE,
  FIGURES,
  HAIR_COLORS,
  OUTFIT_SETS,
  POSITIONS,
} from './character-art.config.mjs';

const MOBILE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_DIR = path.resolve(MOBILE_DIR, '..');
const ART_DIR = path.join(MOBILE_DIR, 'assets/characters');
const TS_OUTPUT = path.join(MOBILE_DIR, 'src/features/character/assets/generatedAssetRegistry.ts');
const PY_OUTPUT = path.join(REPO_DIR, 'backend/apps/progression/appearance_assets.py');

const CANVAS = { width: 444, height: 700 };
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const RGBA_COLOR_TYPE = 6;
const VARIANT_FOLDER = /^colou?rs?$/i;

/** Base layers (customizable), in render order. */
const LAYERS = POSITIONS.filter((position) => position.folder !== undefined);
const CLOTHING_LAYERS = LAYERS.filter((layer) => layer.clothing);
const EQUIPMENT_LAYERS = POSITIONS.filter((position) => position.folder === undefined);
/** Positions an outfit piece may occupy. */
const PIECE_POSITIONS = new Set([...CLOTHING_LAYERS, ...EQUIPMENT_LAYERS].map((p) => p.key));

class AssetError extends Error {}

function numeric(a, b) {
  return a.localeCompare(b, 'en', { numeric: true });
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Case-insensitive child lookup (the pack mixes "MOUTH" and "body"). */
function findEntry(parent, name, isDirectory) {
  const matches = readdirSync(parent, { withFileTypes: true }).filter(
    (entry) => (isDirectory ? entry.isDirectory() : entry.isFile()) && name.test(entry.name),
  );
  if (matches.length > 1) {
    throw new AssetError(`Ambiguous entries in ${parent}: ${matches.map((m) => m.name)}`);
  }
  return matches[0] ? path.join(parent, matches[0].name) : null;
}

function exactName(name) {
  return new RegExp(`^${escapeRegExp(name)}$`, 'i');
}

function relativeToMobile(file) {
  return path.relative(MOBILE_DIR, file).split(path.sep).join('/');
}

/** Checks the PNG header: signature, shared canvas size, 8-bit RGBA. */
function checkPng(file) {
  const header = readFileSync(file).subarray(0, 33);
  if (header.length < 33 || !header.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new AssetError(`Not a PNG file: ${file}`);
  }
  const width = header.readUInt32BE(16);
  const height = header.readUInt32BE(20);
  const colorType = header[25];
  if (width !== CANVAS.width || height !== CANVAS.height || colorType !== RGBA_COLOR_TYPE) {
    throw new AssetError(
      `${file}: expected ${CANVAS.width}x${CANVAS.height} RGBA, got ${width}x${height} color type ${colorType}`,
    );
  }
}

/**
 * Bounding box of the visible (alpha > 0) pixels of an 8-bit RGBA PNG, decoded with
 * Node's zlib only. Used to frame outfit pieces in item thumbnails, so a multipart item
 * shows all of its art and nothing else.
 */
function alphaBounds(file) {
  const png = readFileSync(file);
  const idat = [];
  let interlaced = false;
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') interlaced = data[12] !== 0;
    if (type === 'IDAT') idat.push(data);
    offset += 12 + length;
  }
  if (interlaced) throw new AssetError(`${file}: interlaced PNGs are not supported`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = CANVAS.width * 4;
  let previous = new Uint8Array(stride);
  let [minX, minY, maxX, maxY] = [CANVAS.width, CANVAS.height, -1, -1];
  for (let y = 0; y < CANVAS.height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = new Uint8Array(stride);
    for (let i = 0; i < stride; i += 1) {
      const left = i >= 4 ? row[i - 4] : 0;
      const up = previous[i];
      const upLeft = i >= 4 ? previous[i - 4] : 0;
      row[i] = (line[i] + unfilter(filter, left, up, upLeft)) & 0xff;
    }
    for (let x = 0; x < CANVAS.width; x += 1) {
      if (row[x * 4 + 3] === 0) continue;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    previous = row;
  }
  if (maxX < 0) throw new AssetError(`${file}: the image is fully transparent`);
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** PNG filter predictor (filters 0-4 of the PNG spec). */
function unfilter(filter, left, up, upLeft) {
  switch (filter) {
    case 0:
      return 0;
    case 1:
      return left;
    case 2:
      return up;
    case 3:
      return (left + up) >> 1;
    case 4: {
      const estimate = left + up - upLeft;
      const [toLeft, toUp, toUpLeft] = [left, up, upLeft].map((v) => Math.abs(estimate - v));
      if (toLeft <= toUp && toLeft <= toUpLeft) return left;
      return toUp <= toUpLeft ? up : upLeft;
    }
    default:
      throw new AssetError(`Unknown PNG filter type ${filter}`);
  }
}

function unionBounds(boxes) {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x, y, width: right - x, height: bottom - y };
}

/** PNG files of a folder (case-insensitive extension); other files are skipped. */
function pngFiles(directory, skipped) {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .flatMap((entry) => {
      if (!/\.png$/i.test(entry.name)) {
        skipped.push(path.join(directory, entry.name));
        return [];
      }
      return [entry.name];
    })
    .sort(numeric);
}

// --- Base set ---------------------------------------------------------------------------

/** Option key of a base-set file name, or null when the file is not an option. */
function optionOf(layer, name) {
  if (layer.source === 'hair') {
    const match = /^(\d+)([b-h]?)\.png$/i.exec(name);
    return match ? { option: String(Number(match[1])), letter: match[2].toLowerCase() } : null;
  }
  const numbered = /^(\d+)\.png$/i.exec(name);
  if (numbered) return { option: String(Number(numbered[1])), letter: '' };
  const named = (layer.named ?? []).find((option) => exactName(`${option}.png`).test(name));
  return named ? { option: named, letter: '' } : null;
}

function scanLayer(baseRoot, layer, skipped) {
  const folder = findEntry(baseRoot, exactName(layer.folder), true);
  if (!folder) throw new AssetError(`Missing asset folder "${layer.folder}" in ${baseRoot}`);
  const sourceFolder = layer.source === 'plain' ? folder : findEntry(folder, VARIANT_FOLDER, true);
  if (!sourceFolder) throw new AssetError(`Missing color subfolder in ${folder}`);

  const options = new Map();
  for (const name of pngFiles(sourceFolder, skipped)) {
    const parsed = optionOf(layer, name);
    if (!parsed) {
      skipped.push(path.join(sourceFolder, name)); // e.g. body masks such as arm_left.png
      continue;
    }
    const file = path.join(sourceFolder, name);
    checkPng(file);
    const variants = options.get(parsed.option) ?? new Map();
    if (variants.has(parsed.letter)) {
      throw new AssetError(`Duplicate asset for ${layer.key} option ${parsed.option}: ${file}`);
    }
    variants.set(parsed.letter, relativeToMobile(file));
    options.set(parsed.option, variants);
  }
  if (options.size === 0) throw new AssetError(`No assets found for layer "${layer.key}"`);

  const result = {};
  for (const option of [...options.keys()].sort(numeric)) {
    const variants = options.get(option);
    if (layer.source === 'hair') {
      result[option] = {};
      for (const [letter, colorName] of HAIR_COLORS) {
        const file = variants.get(letter);
        if (!file) {
          throw new AssetError(`${layer.key} style ${option} has no "${colorName}" variant`);
        }
        result[option][colorName] = file;
      }
    } else {
      result[option] = variants.get('');
    }
  }
  return result;
}

// --- Outfit sets ------------------------------------------------------------------------

/** `files` from the config as figure -> file names. */
function filesByFigure(setKey, pieceKey, files) {
  const asList = (value) => (Array.isArray(value) ? value : [value]);
  if (typeof files === 'string' || Array.isArray(files)) {
    return Object.fromEntries(FIGURES.map((figure) => [figure, asList(files)]));
  }
  const missing = FIGURES.filter((figure) => files[figure] === undefined);
  if (missing.length > 0) {
    // Every piece must fit every body, so no combination can render broken art.
    throw new AssetError(`${setKey}.${pieceKey} has no ${missing.join('/')} cut`);
  }
  return Object.fromEntries(FIGURES.map((figure) => [figure, asList(files[figure])]));
}

function scanSet(root, setKey, definition, skipped) {
  const folder = findEntry(root, exactName(definition.folder), true);
  if (!folder) throw new AssetError(`Missing outfit set folder "${definition.folder}"`);
  const used = new Set();
  const pieces = {};
  for (const [pieceKey, piece] of Object.entries(definition.pieces)) {
    if (!PIECE_POSITIONS.has(piece.layer)) {
      throw new AssetError(`${setKey}.${pieceKey}: "${piece.layer}" is not an equipment position`);
    }
    const images = {};
    const boxes = [];
    for (const [figure, names] of Object.entries(filesByFigure(setKey, pieceKey, piece.files))) {
      images[figure] = names.map((name) => {
        const file = findEntry(folder, exactName(name), false);
        if (!file)
          throw new AssetError(`${setKey}.${pieceKey}: missing ${definition.folder}/${name}`);
        checkPng(file);
        boxes.push(alphaBounds(file));
        used.add(path.basename(file).toLowerCase());
        return relativeToMobile(file);
      });
    }
    pieces[`${setKey}.${pieceKey}`] = {
      set: setKey,
      layer: piece.layer,
      bounds: unionBounds(boxes),
      images,
    };
  }
  const unused = new Set(Object.keys(definition.unused ?? {}).map((name) => name.toLowerCase()));
  for (const name of pngFiles(folder, skipped)) {
    const key = name.toLowerCase();
    if (unused.has(key)) {
      skipped.push(path.join(folder, name));
    } else if (!used.has(key)) {
      throw new AssetError(
        `Unregistered artwork ${definition.folder}/${name}: add it to a piece or to "unused"`,
      );
    }
  }
  return pieces;
}

export function scan(root) {
  const skipped = [];
  const baseRoot = findEntry(root, exactName(BASE_SET_FOLDER), true);
  if (!baseRoot) throw new AssetError(`Missing base set folder in ${root}`);
  const layers = {};
  for (const layer of LAYERS) {
    layers[layer.key] = scanLayer(baseRoot, layer, skipped);
  }
  const pieces = {};
  for (const [setKey, definition] of Object.entries(OUTFIT_SETS)) {
    Object.assign(pieces, scanSet(root, setKey, definition, skipped));
  }
  validateConfig(layers);
  return {
    layers,
    pieces,
    skipped: skipped
      .map((file) => path.relative(root, file).split(path.sep).join('/'))
      .sort(numeric),
  };
}

/** The hand-written configuration must only name options that exist in the art. */
function validateConfig(layers) {
  for (const dress of BODYSUIT_DRESSES) {
    if (!layers.dress[dress]) throw new AssetError(`Bodysuit dress "${dress}" does not exist`);
  }
  for (const [body, figure] of Object.entries(BODY_FIGURES)) {
    if (!layers.body[body]) throw new AssetError(`Figure given for unknown body "${body}"`);
    if (!FIGURES.includes(figure)) throw new AssetError(`Unknown figure "${figure}"`);
  }
  if (!FIGURES.includes(DEFAULT_FIGURE)) throw new AssetError(`Unknown figure "${DEFAULT_FIGURE}"`);
  for (const layer of LAYERS) {
    const option = DEFAULT_APPEARANCE[layer.key];
    if (option === null && layer.required) {
      throw new AssetError(`Default appearance leaves required layer "${layer.key}" empty`);
    }
    if (option !== null && !layers[layer.key][option]) {
      throw new AssetError(`Default appearance names unknown ${layer.key} "${option}"`);
    }
  }
}

// --- Output rendering ---------------------------------------------------------------------

const HEADER = 'GENERATED by mobile/scripts/generate-character-assets.mjs. Do not edit by hand;';
const REGENERATE = 'run `npm run generate:character-assets` in mobile/ after changing the art.';

function requireExpression(file) {
  // Relative to src/features/character/assets/.
  return `require('../../../../${file}')`;
}

function quoted(values) {
  return values.map((value) => `'${value}'`).join(', ');
}

function renderSources(model, layers) {
  return layers.map((layer) => {
    const options = Object.entries(model.layers[layer.key]).map(([option, value]) => {
      if (typeof value === 'string') return `'${option}': ${requireExpression(value)},`;
      const colors = Object.entries(value).map(
        ([color, file]) => `${color}: ${requireExpression(file)},`,
      );
      return `'${option}': {\n${colors.join('\n')}\n},`;
    });
    return `${layer.key}: {\n${options.join('\n')}\n},`;
  });
}

function renderPieces(model) {
  return Object.entries(model.pieces).map(([id, piece]) => {
    const images = Object.entries(piece.images).map(
      ([figure, files]) => `${figure}: [${files.map(requireExpression).join(', ')}],`,
    );
    return `'${id}': { set: '${piece.set}', layer: '${piece.layer}', bounds: ${JSON.stringify(piece.bounds)}, images: {\n${images.join('\n')}\n} },`;
  });
}

async function renderTypeScript(model) {
  const hairLayers = LAYERS.filter((layer) => layer.source === 'hair');
  const plainLayers = LAYERS.filter((layer) => layer.source !== 'hair');
  const code = `// ${HEADER}
// ${REGENERATE}
import type { ImageSourcePropType } from 'react-native';

/** Shared canvas of every layer (px); layers stack at the same origin. */
export const CHARACTER_CANVAS = { width: ${CANVAS.width}, height: ${CANVAS.height} } as const;

/** Every layer position, bottom to top: base layers and equipment-only positions. */
export const RENDER_ORDER = [${quoted(POSITIONS.map((position) => position.key))}] as const;
export type RenderLayer = (typeof RENDER_ORDER)[number];

/** Base layers players customize, bottom to top. */
export const LAYER_ORDER = [${quoted(LAYERS.map((layer) => layer.key))}] as const;
export type AppearanceLayer = (typeof LAYER_ORDER)[number];

/** Positions only equipment fills. */
export const EQUIPMENT_LAYERS = [${quoted(EQUIPMENT_LAYERS.map((layer) => layer.key))}] as const;
export type EquipmentLayer = (typeof EQUIPMENT_LAYERS)[number];

export const REQUIRED_LAYERS: ReadonlySet<AppearanceLayer> = new Set([${quoted(
    LAYERS.filter((layer) => layer.required).map((layer) => layer.key),
  )}]);

/** Base layers that equipment may also fill or hide. */
export const CLOTHING_LAYERS: ReadonlySet<AppearanceLayer> = new Set([${quoted(
    CLOTHING_LAYERS.map((layer) => layer.key),
  )}]);

/** Layers drawn in the shared hair color. */
export const HAIR_LAYERS = [${quoted(hairLayers.map((layer) => layer.key))}] as const;
export type HairLayer = (typeof HAIR_LAYERS)[number];
export type PlainLayer = Exclude<AppearanceLayer, HairLayer>;

export const HAIR_COLORS = [${quoted(HAIR_COLORS.map(([, name]) => name))}] as const;
export type HairColor = (typeof HAIR_COLORS)[number];

/** Dresses that can be worn with a bottom (bodysuits); other dresses replace it. */
export const BODYSUIT_DRESSES: ReadonlySet<string> = new Set([${quoted(BODYSUIT_DRESSES)}]);

export type CharacterAppearance = { hair_color: HairColor } & Record<AppearanceLayer, string | null>;

export const DEFAULT_APPEARANCE: CharacterAppearance = ${JSON.stringify(DEFAULT_APPEARANCE)};

/** Cuts of figure-fitted garments; the body picks one. */
export const FIGURES = [${quoted(FIGURES)}] as const;
export type Figure = (typeof FIGURES)[number];

/** Bodies with a figure of their own; every other body uses DEFAULT_FIGURE. */
export const BODY_FIGURES: Readonly<Record<string, Figure>> = ${JSON.stringify(BODY_FIGURES)};
export const DEFAULT_FIGURE: Figure = '${DEFAULT_FIGURE}';

/** Option key -> image, for layers with one image per option. */
export const PLAIN_LAYER_SOURCES: Readonly<
  Record<PlainLayer, Readonly<Record<string, ImageSourcePropType>>>
> = {
${renderSources(model, plainLayers).join('\n')}
};

/** Style key -> color -> image, for layers drawn in the shared hair color. */
export const HAIR_LAYER_SOURCES: Readonly<
  Record<HairLayer, Readonly<Record<string, Readonly<Record<HairColor, ImageSourcePropType>>>>>
> = {
${renderSources(model, hairLayers).join('\n')}
};

/** Part of the shared canvas (px). */
export interface CanvasRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Outfit-set art, drawn at one position (several images = e.g. left + right). */
export interface EquipmentPiece {
  set: string;
  layer: RenderLayer;
  /** Where its visible pixels are on the canvas (all cuts and files together). */
  bounds: CanvasRegion;
  images: Readonly<Record<Figure, readonly ImageSourcePropType[]>>;
}

/** Piece id ("<set>.<piece>") -> art. Items choose pieces (server catalog). */
export const EQUIPMENT_PIECES: Readonly<Record<string, EquipmentPiece>> = {
${renderPieces(model).join('\n')}
};
`;
  const options = await prettier.resolveConfig(TS_OUTPUT);
  return prettier.format(code, { ...options, filepath: TS_OUTPUT });
}

function pyTuple(values, indent) {
  const pad = ' '.repeat(indent);
  return `(\n${values.map((value) => `${pad}    "${value}",`).join('\n')}\n${pad})`;
}

function pyFrozenset(values) {
  return `frozenset(\n    ${pyTuple(values, 4)}\n)`;
}

function renderPython(model) {
  const options = LAYERS.map(
    (layer) => `        "${layer.key}": ${pyTuple(Object.keys(model.layers[layer.key]), 8)},`,
  );
  const defaults = Object.entries(DEFAULT_APPEARANCE).map(
    ([key, value]) => `        "${key}": ${value === null ? 'None' : `"${value}"`},`,
  );
  const pieces = Object.entries(model.pieces).map(
    ([id, piece]) => `        "${id}": "${piece.layer}",`,
  );
  return `"""${HEADER}
${REGENERATE}

Character art that exists in the bundle (mobile/assets/characters/). The server validates
appearances and item looks against this manifest; the app renders the same files.
"""

from collections.abc import Mapping
from types import MappingProxyType

CANVAS_SIZE = (${CANVAS.width}, ${CANVAS.height})

# Every layer position, bottom to top: base layers and equipment-only positions.
RENDER_ORDER: tuple[str, ...] = ${pyTuple(
    POSITIONS.map((position) => position.key),
    0,
  )}

# Base layers players customize, bottom to top.
LAYER_ORDER: tuple[str, ...] = ${pyTuple(
    LAYERS.map((layer) => layer.key),
    0,
  )}

REQUIRED_LAYERS: frozenset[str] = ${pyFrozenset(
    LAYERS.filter((layer) => layer.required).map((layer) => layer.key),
  )}

# Base layers that equipment may also fill or hide.
CLOTHING_LAYERS: frozenset[str] = ${pyFrozenset(CLOTHING_LAYERS.map((layer) => layer.key))}

# Layers drawn in the one shared hair color.
HAIR_LAYERS: frozenset[str] = ${pyFrozenset(
    LAYERS.filter((layer) => layer.source === 'hair').map((layer) => layer.key),
  )}

HAIR_COLORS: tuple[str, ...] = ${pyTuple(
    HAIR_COLORS.map(([, name]) => name),
    0,
  )}

# Dresses that can be worn with a bottom (bodysuits); other dresses replace it.
BODYSUIT_DRESSES: frozenset[str] = ${pyFrozenset(BODYSUIT_DRESSES)}

LAYER_OPTIONS: Mapping[str, tuple[str, ...]] = MappingProxyType(
    {
${options.join('\n')}
    }
)

DEFAULT_APPEARANCE: Mapping[str, str | None] = MappingProxyType(
    {
${defaults.join('\n')}
    }
)

# Outfit-set art: piece id -> the layer position it is drawn at.
PIECE_LAYERS: Mapping[str, str] = MappingProxyType(
    {
${pieces.join('\n')}
    }
)
`;
}

// --- Command line ---------------------------------------------------------------------------

async function main(argv) {
  const rootIndex = argv.indexOf('--root');
  const root = rootIndex >= 0 ? path.resolve(argv[rootIndex + 1]) : ART_DIR;
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new AssetError(`Asset folder not found: ${root}`);
  }
  const model = scan(root);
  if (argv.includes('--json')) {
    process.stdout.write(JSON.stringify(model, null, 2));
    return 0;
  }
  const outputs = [
    [TS_OUTPUT, await renderTypeScript(model)],
    [PY_OUTPUT, renderPython(model)],
  ];
  if (argv.includes('--check')) {
    const stale = outputs.filter(
      ([file, content]) => !existsSync(file) || readFileSync(file, 'utf8') !== content,
    );
    for (const [file] of stale) console.error(`Out of date: ${path.relative(REPO_DIR, file)}`);
    return stale.length === 0 ? 0 : 1;
  }
  for (const [file, content] of outputs) writeFileSync(file, content, 'utf8');
  const optionCount = Object.values(model.layers).reduce(
    (total, options) => total + Object.keys(options).length,
    0,
  );
  console.warn(
    `Generated ${optionCount} options across ${LAYERS.length} layers and ` +
      `${Object.keys(model.pieces).length} outfit pieces; ${model.skipped.length} files unused.`,
  );
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.error(error instanceof AssetError ? `Asset error: ${error.message}` : error);
      process.exit(2);
    },
  );
}
