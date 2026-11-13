import { describe, expect, it } from '@jest/globals';

import {
  defaultAppearance,
  describeAppearance,
  portraitModel,
  resolvePortrait,
} from './appearance';
import { CATALOG } from './testFixtures';

describe('appearance', () => {
  it('starts every feature at its catalog default', () => {
    expect(defaultAppearance(CATALOG.appearance)).toEqual({
      skin_tone: 'sand',
      hairstyle: 'short',
      outfit: 'class',
    });
  });

  it('uses the class color for the class outfit and a fixed color otherwise', () => {
    const classOutfit = resolvePortrait({ outfit: 'class' }, CATALOG.appearance, '#B0413E');
    const robe = resolvePortrait({ outfit: 'robe' }, CATALOG.appearance, '#B0413E');

    expect(classOutfit.outfitColor).toBe('#B0413E');
    expect(robe.outfitColor).toBe('#3D3F8F');
    expect(robe.backgroundColor).toBe('#B0413E');
  });

  it('falls back to defaults for missing or unknown choices', () => {
    const layers = resolvePortrait({ skin_tone: 'teal' }, CATALOG.appearance, '#000000');

    expect(layers.skinColor).toBe('#E8B998');
    expect(layers.hairstyle).toBe('short');
  });

  it('describes the portrait for screen readers', () => {
    expect(describeAppearance({ skin_tone: 'umber', hairstyle: 'curly' }, CATALOG.appearance)).toBe(
      'Umber skin tone, Curly hairstyle, Class colors outfit',
    );
    expect(portraitModel({}, CATALOG, 'mage').layers.backgroundColor).toBe('#3D5AFE');
  });
});
