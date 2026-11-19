/// <reference types="node" />
/**
 * Design tokens are the only place for raw colors and type/border/state values: every
 * component styles itself with `constants/theme.ts`. Colors that come from the server
 * catalog (rarity, class theme, category) are data, not literals, so they pass.
 */
import { describe, expect, it } from '@jest/globals';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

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
    // Fixtures stand in for server data; generated files are not styled code.
    const isData = name === 'testFixtures.ts' || name.startsWith('generated');
    return isSource && !isData && !ALLOWED.has(file) ? [file] : [];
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
