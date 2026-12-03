/// <reference types="node" />
/**
 * Design tokens are the only place for raw colors and type/border/state values: every
 * component styles itself with `constants/theme.ts`. Category colors come from the
 * server as data, not literals, so they pass.
 */
import { describe, expect, it } from '@jest/globals';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { palettes, type ColorScheme, type ColorToken } from './theme';

const SRC = path.resolve(__dirname, '..');
const ALLOWED = new Set([path.join(SRC, 'constants', 'theme.ts')]);

const RAW_VALUES: readonly [string, RegExp][] = [
  ['hex color', /#[0-9a-fA-F]{3,8}\b/],
  ['rgb() color', /\brgba?\(/],
  ['font size', /fontSize: \d/],
  ['font weight', /fontWeight: '\d/],
  ['border width', /border\w*Width: \d/],
  ['opacity', /opacity: 0?\.\d/],
];

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const file = path.join(directory, name);
    if (statSync(file).isDirectory()) return sourceFiles(file);
    const isSource = /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name);
    // Generated files are not styled code.
    const isGenerated = name.startsWith('generated');
    return isSource && !isGenerated && !ALLOWED.has(file) ? [file] : [];
  });
}

describe('design tokens', () => {
  it('keeps raw palette and type values out of components', () => {
    const offenders = sourceFiles(SRC).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, index) =>
          RAW_VALUES.filter(([, pattern]) => pattern.test(line)).map(
            ([kind]) => `${path.relative(SRC, file)}:${index + 1} ${kind}: ${line.trim()}`,
          ),
        ),
    );

    expect(offenders).toEqual([]);
  });
});

/** WCAG relative luminance of a #RRGGBB color. */
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: string, background: string): number {
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

// Text roles and the surfaces they are drawn on (WCAG AA for normal text: 4.5:1).
const READABLE_PAIRS: readonly [ColorToken, ColorToken][] = [
  ...(['text', 'textMuted', 'primary', 'danger', 'success', 'warning'] as const).flatMap(
    (foreground) =>
      (['background', 'surface'] as const).map((background): [ColorToken, ColorToken] => [
        foreground,
        background,
      ]),
  ),
  ['text', 'chip'],
  ['primary', 'chip'],
  ['text', 'warningSurface'],
  ['warning', 'warningSurface'],
  ['primaryText', 'primary'],
  ['primaryText', 'danger'],
  ['primaryText', 'success'],
];

describe.each(Object.keys(palettes) as ColorScheme[])('%s palette', (scheme) => {
  it.each(READABLE_PAIRS)('keeps %s readable on %s', (foreground, background) => {
    const palette = palettes[scheme];
    expect(contrast(palette[foreground], palette[background])).toBeGreaterThanOrEqual(4.5);
  });
});
