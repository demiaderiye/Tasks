/// <reference types="node" />
/**
 * The asset pipeline: scripts/generate-character-assets.mjs scans mobile/assets/characters/
 * (base set + outfit sets, described by scripts/character-art.config.mjs) and writes the
 * app registry plus the server manifest. These tests run the real script.
 */
import { describe, expect, it, jest } from '@jest/globals';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  BODY_FIGURES,
  BODYSUIT_DRESSES,
  DEFAULT_APPEARANCE,
  EQUIPMENT_PIECES,
  FIGURES,
  HAIR_COLORS,
  HAIR_LAYERS,
  HAIR_LAYER_SOURCES,
  LAYER_ORDER,
  PLAIN_LAYER_SOURCES,
  RENDER_ORDER,
  REQUIRED_LAYERS,
  type AppearanceLayer,
} from './generatedAssetRegistry';

// Each test runs the real generator, which decodes every outfit PNG (about 3 s).
jest.setTimeout(30_000);

const ALL_SOURCES: Record<AppearanceLayer, object> = {
  ...PLAIN_LAYER_SOURCES,
  ...HAIR_LAYER_SOURCES,
};

const MOBILE_DIR = path.resolve(__dirname, '../../../..');
const ART_DIR = path.join(MOBILE_DIR, 'assets/characters');
const SCRIPT = path.join(MOBILE_DIR, 'scripts/generate-character-assets.mjs');

interface ScanResult {
  layers: Record<string, Record<string, string | Record<string, string>>>;
  pieces: Record<
    string,
    {
      set: string;
      layer: string;
      bounds: { x: number; y: number; width: number; height: number };
      images: Record<string, string[]>;
    }
  >;
  skipped: string[];
}

function runScript(...args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
}

function scanJson(root: string): ScanResult {
  return JSON.parse(
    execFileSync(process.execPath, [SCRIPT, '--root', root, '--json'], { encoding: 'utf8' }),
  ) as ScanResult;
}

/** Only the header matters to the scanner: signature + IHDR (size, depth, color type). */
function pngHeader(width = 444, height = 700, colorType = 6): Buffer {
  const header = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write('IHDR', 12, 'ascii');
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  header[24] = 8;
  header[25] = colorType;
  return header;
}

const HAIR_LETTERS = ['', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

/** The real outfit-set folders (small) next to a minimal fake base set with traps. */
function fixturePack(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'character-assets-'));
  const write = (relative: string, content: Buffer | string = pngHeader()) => {
    mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    writeFileSync(path.join(root, relative), content);
  };
  for (const folder of readdirSync(ART_DIR)) {
    if (folder !== 'base_set')
      cpSync(path.join(ART_DIR, folder), path.join(root, folder), { recursive: true });
  }
  for (const folder of ['body', 'PUPILS', 'EYELASHES', 'EYEBROWS', 'BEARD', 'MOUTH']) {
    for (let n = 1; n <= 16; n += 1) write(`base_set/${folder}/${n}.png`);
  }
  for (const body of ['elf', 'female_buff', 'male_buff']) write(`base_set/body/${body}.png`);
  for (const [folder, colors] of [
    ['top', 'colors'],
    ['bottom', 'color'],
    ['dress', 'COLORS'],
    ['gloves', 'COLOR'],
    ['shoes', 'COLOR'],
  ] as const) {
    for (let n = 1; n <= 12; n += 1) write(`base_set/${folder}/${colors}/${n}.png`);
    write(`base_set/${folder}/1.png`); // uncolored master: not an option
  }
  for (const folder of ['hair', 'hair_back', 'bangs', 'hair_bonus']) {
    for (const letter of HAIR_LETTERS) write(`base_set/${folder}/COLOR/1${letter}.png`);
  }
  write('base_set/body/arm_left.png'); // recoloring mask: skipped
  write('base_set/MOUTH/notes.txt', 'not an image');
  return root;
}

describe('asset registry generator', () => {
  it('reports the committed registry and server manifest as up to date', () => {
    const result = runScript('--check');

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('is deterministic', () => {
    const root = fixturePack();

    expect(scanJson(root)).toEqual(scanJson(root));
  });

  it('handles folder casing, skips masks and non-images, and keys options by number', () => {
    const scan = scanJson(fixturePack());

    expect(Object.keys(scan.layers)).toEqual([...LAYER_ORDER]);
    expect(Object.keys(scan.layers.mouth ?? {})).toHaveLength(16);
    expect(Object.keys(scan.layers.top ?? {})).toEqual(
      Array.from({ length: 12 }, (_, i) => String(i + 1)),
    );
    expect(Object.keys(scan.layers.body ?? {}).slice(-3)).toEqual([
      'elf',
      'female_buff',
      'male_buff',
    ]);
    expect(scan.layers.hair?.['1']).toEqual({
      dark_brown: expect.stringMatching(/hair\/COLOR\/1\.png$/),
      ginger: expect.stringMatching(/hair\/COLOR\/1b\.png$/),
      red: expect.any(String),
      light_brown: expect.any(String),
      blonde: expect.any(String),
      black: expect.any(String),
      white: expect.any(String),
      gray: expect.stringMatching(/hair\/COLOR\/1h\.png$/),
    });
    expect(scan.skipped).toEqual([
      'base_set/body/arm_left.png',
      'base_set/MOUTH/notes.txt',
      'elven_guard_set/gloves.png',
    ]);
  });

  it('groups outfit files into pieces with both figure cuts', () => {
    const { pieces } = scanJson(fixturePack());

    expect(pieces['high_knight.pauldrons']).toMatchObject({
      set: 'high_knight',
      layer: 'pauldrons',
      images: {
        female: [
          expect.stringMatching(/left_sholder_guard/),
          expect.stringMatching(/right_sholder_guard/),
        ],
        male: [
          expect.stringMatching(/left_sholder_guard/),
          expect.stringMatching(/right_sholder_guard/),
        ],
      },
    });
    expect(pieces['monk.wrap_top']?.images).toEqual({
      female: [expect.stringMatching(/monk_set\/top_female\.png$/)],
      male: [expect.stringMatching(/monk_set\/top_male\.png$/)],
    });
  });

  it('measures where each piece is drawn, for item thumbnails', () => {
    const { pieces } = scanJson(fixturePack());

    // Checked against an image editor's bounding box of sword.png.
    expect(pieces['high_knight.sword']?.bounds).toEqual({ x: 79, y: 477, width: 203, height: 180 });
    // Left + right files: one box around both.
    const pauldrons = pieces['high_knight.pauldrons']?.bounds;
    expect(pauldrons?.width).toBeGreaterThan(100);
  });

  it('rejects outfit artwork that no piece uses', () => {
    const root = fixturePack();
    writeFileSync(path.join(root, 'rogue_set/rogue_hat.png'), pngHeader());

    const result = runScript('--root', root, '--json');

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/Unregistered artwork rogue_set\/rogue_hat\.png/);
  });

  it('rejects a piece whose file is missing', () => {
    const root = fixturePack();
    rmSync(path.join(root, 'high_knight_set/sword.png'));

    expect(runScript('--root', root, '--json').stderr).toMatch(
      /high_knight\.sword: missing high_knight_set\/sword\.png/,
    );
  });

  it('rejects an image that does not fit the shared canvas', () => {
    const root = fixturePack();
    writeFileSync(path.join(root, 'base_set/MOUTH/17.png'), pngHeader(300, 300));

    const result = runScript('--root', root, '--json');

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/MOUTH.17\.png: expected 444x700 RGBA, got 300x300/);
  });

  it('checks outfit art against the canvas too', () => {
    const root = fixturePack();
    writeFileSync(path.join(root, 'mage_set/mage_cape.png'), pngHeader(444, 600));

    expect(runScript('--root', root, '--json').stderr).toMatch(/mage_cape\.png: expected 444x700/);
  });

  it('rejects a file that is not really a PNG', () => {
    const root = fixturePack();
    writeFileSync(path.join(root, 'base_set/BEARD/9.png'), 'plain text');

    expect(runScript('--root', root, '--json').stderr).toMatch(/Not a PNG file/);
  });

  it('rejects two files that map to the same option', () => {
    const root = fixturePack();
    writeFileSync(path.join(root, 'base_set/PUPILS/03.png'), pngHeader());

    expect(runScript('--root', root, '--json').stderr).toMatch(
      /Duplicate asset for pupils option 3/,
    );
  });

  it('rejects a hair style missing one of the shared colors', () => {
    const root = fixturePack();
    writeFileSync(path.join(root, 'base_set/bangs/COLOR/2.png'), pngHeader());

    expect(runScript('--root', root, '--json').stderr).toMatch(/bangs style 2 has no "ginger"/);
  });
});

describe('generated registry', () => {
  const scan = scanJson(ART_DIR);

  it('keeps every base option of the audited pack (saved appearances stay valid)', () => {
    const counts = Object.fromEntries(
      Object.entries(scan.layers).map(([layer, options]) => [layer, Object.keys(options).length]),
    );

    // 29 skin tones + 3 named bodies; every other count is unchanged since 2026-11-13.
    expect(counts).toEqual({
      hair_back: 12,
      body: 32,
      pupils: 16,
      eyelashes: 5,
      eyebrows: 5,
      beard: 5,
      mouth: 20,
      shoes: 4,
      dress: 7,
      bottom: 8,
      top: 12,
      gloves: 6,
      hair_bonus: 5,
      hair: 12,
      bangs: 13,
    });
  });

  it('has sources for every layer and piece, and every source file exists', () => {
    const files = [
      ...Object.values(scan.layers).flatMap((options) =>
        Object.values(options).flatMap((value) =>
          typeof value === 'string' ? [value] : Object.values(value),
        ),
      ),
      ...Object.values(scan.pieces).flatMap((piece) => Object.values(piece.images).flat()),
    ];

    expect(files.length).toBeGreaterThan(500);
    expect(files.every((file) => existsSync(path.join(MOBILE_DIR, file)))).toBe(true);
    for (const layer of LAYER_ORDER) {
      expect(Object.keys(ALL_SOURCES[layer])).toEqual(Object.keys(scan.layers[layer] ?? {}));
    }
    expect(Object.keys(EQUIPMENT_PIECES)).toEqual(Object.keys(scan.pieces));
  });

  it('draws every piece at a known position with an image for every figure', () => {
    for (const piece of Object.values(EQUIPMENT_PIECES)) {
      expect(RENDER_ORDER).toContain(piece.layer);
      for (const figure of FIGURES) expect(piece.images[figure].length).toBeGreaterThan(0);
    }
  });

  it('gives every hair style all shared colors', () => {
    for (const layer of HAIR_LAYERS) {
      for (const colors of Object.values(HAIR_LAYER_SOURCES[layer])) {
        expect(Object.keys(colors)).toEqual([...HAIR_COLORS]);
      }
    }
  });

  it('has a default appearance that fills every required layer with a real option', () => {
    for (const layer of LAYER_ORDER) {
      const option = DEFAULT_APPEARANCE[layer];
      if (REQUIRED_LAYERS.has(layer)) expect(option).not.toBeNull();
      if (option !== null) expect(ALL_SOURCES[layer]).toHaveProperty(option);
    }
    expect([...BODYSUIT_DRESSES].every((dress) => dress in PLAIN_LAYER_SOURCES.dress)).toBe(true);
    expect(Object.keys(BODY_FIGURES).every((body) => body in PLAIN_LAYER_SOURCES.body)).toBe(true);
  });
});
