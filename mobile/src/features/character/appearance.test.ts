import { describe, expect, it } from '@jest/globals';

import {
  DEFAULT_APPEARANCE,
  LAYER_ORDER,
  applyHairColor,
  applyLayerChoice,
  dressConflicts,
  figureOf,
  itemThumbnail,
  layerOptions,
  renderedLayers,
  sameAppearance,
  sanitizeAppearance,
  withEquipment,
  CHARACTER_REGIONS,
} from './appearance';
import { EQUIPMENT_PIECES, RENDER_ORDER } from './assets/generatedAssetRegistry';

const HIGH_KNIGHT_CUIRASS = {
  top: 'high_knight.undershirt',
  torso: 'high_knight.breastplate',
  collar: 'high_knight.gorget',
  pauldrons: 'high_knight.pauldrons',
};
const HIGH_KNIGHT_LEGGUARDS = {
  underwear: 'high_knight.bodysuit',
  bottom: null,
  hips: 'high_knight.tassets',
};
const ELVEN_CAPE = { back: 'elven_guard.cape', mantle: 'elven_guard.cape_mantle' };

describe('renderedLayers', () => {
  it('stacks the chosen layers bottom to top and skips empty ones', () => {
    const appearance = { ...DEFAULT_APPEARANCE, hair_back: '11', beard: '2' };

    const layers = renderedLayers(appearance).map((entry) => entry.layer);

    expect(layers).toEqual(LAYER_ORDER.filter((layer) => appearance[layer] !== null));
    expect(layers[0]).toBe('hair_back'); // behind the body
    expect(layers.indexOf('mouth')).toBeLessThan(layers.indexOf('hair'));
    expect(layers.indexOf('bottom')).toBeLessThan(layers.indexOf('top'));
  });

  it('draws hair layers in the shared hair color', () => {
    const brown = renderedLayers(DEFAULT_APPEARANCE).find((entry) => entry.layer === 'hair');
    const blonde = renderedLayers(applyHairColor(DEFAULT_APPEARANCE, 'blonde')).find(
      (entry) => entry.layer === 'hair',
    );

    expect(brown?.source).toBeDefined();
    expect(blonde?.source).not.toEqual(brown?.source);
  });
});

describe('sanitizeAppearance', () => {
  it('keeps valid choices', () => {
    const saved = { ...DEFAULT_APPEARANCE, hair: '5', hair_color: 'red', beard: '1' };

    expect(sanitizeAppearance(saved)).toEqual(saved);
  });

  it('falls back to the default for missing, unknown or outdated choices', () => {
    const sanitized = sanitizeAppearance({ hair: '999', hair_color: 'teal', top: 'jacket' });

    expect(sanitized).toEqual({ ...DEFAULT_APPEARANCE });
    expect(sanitizeAppearance(null)).toEqual(DEFAULT_APPEARANCE);
  });

  it('never leaves a required layer empty but allows removing optional ones', () => {
    const sanitized = sanitizeAppearance({ ...DEFAULT_APPEARANCE, body: null, hair: null });

    expect(sanitized.body).toBe(DEFAULT_APPEARANCE.body);
    expect(sanitized.hair).toBeNull();
  });

  it('drops a dress that clashes with the saved top', () => {
    expect(sanitizeAppearance({ ...DEFAULT_APPEARANCE, dress: '5' }).dress).toBeNull();
  });
});

describe('applyLayerChoice', () => {
  it('lets a gown replace both the top and the bottom', () => {
    const gown = applyLayerChoice(DEFAULT_APPEARANCE, 'dress', '5');

    expect([gown.dress, gown.top, gown.bottom]).toEqual(['5', null, null]);
    expect(dressConflicts(gown)).toEqual([]);
  });

  it('keeps the bottom under a bodysuit', () => {
    const bodysuit = applyLayerChoice(DEFAULT_APPEARANCE, 'dress', '3');

    expect([bodysuit.dress, bodysuit.top, bodysuit.bottom]).toEqual(['3', null, '1']);
  });

  it('takes the dress off when a top is chosen again', () => {
    const gown = applyLayerChoice(DEFAULT_APPEARANCE, 'dress', '5');

    expect(applyLayerChoice(gown, 'top', '2')).toEqual({ ...gown, top: '2', dress: null });
  });

  it('removes optional layers', () => {
    expect(applyLayerChoice(DEFAULT_APPEARANCE, 'hair', null).hair).toBeNull();
  });
});

describe('equipment', () => {
  it('shows equipped items that have art, ignoring overrides this release cannot draw', () => {
    const look = withEquipment(DEFAULT_APPEARANCE, [
      { shoes: '3' },
      { wings: '1' }, // unknown position
      { top: '99' }, // unknown option
      { weapon: 'elven_guard.cape' }, // a real piece, but not drawn at that position
      { body: null }, // a required layer is never hidden
    ]);

    expect(look).toEqual({ ...DEFAULT_APPEARANCE, shoes: '3' });
  });

  it('draws one item as several pieces at their own positions', () => {
    const look = withEquipment(DEFAULT_APPEARANCE, [HIGH_KNIGHT_CUIRASS]);
    const layers = renderedLayers(look).map((entry) => entry.layer);

    expect(layers.filter((layer) => layer === 'pauldrons')).toHaveLength(2); // left + right
    expect(layers).toEqual(expect.arrayContaining(['top', 'torso', 'collar']));
    // Stacked in the central order, whatever order the item lists its pieces in.
    expect(layers).toEqual(
      [...layers].sort((a, b) => RENDER_ORDER.indexOf(a) - RENDER_ORDER.indexOf(b)),
    );
  });

  it('hangs a cape behind the body and its collar in front', () => {
    const layers = renderedLayers(withEquipment(DEFAULT_APPEARANCE, [ELVEN_CAPE])).map(
      (entry) => entry.layer,
    );

    expect(layers[0]).toBe('back');
    expect(layers.indexOf('mantle')).toBeGreaterThan(layers.indexOf('top'));
    expect(layers.indexOf('mantle')).toBeLessThan(layers.indexOf('hair'));
  });

  it('hides base clothing the item replaces, but never another item art', () => {
    const legs = withEquipment(DEFAULT_APPEARANCE, [HIGH_KNIGHT_LEGGUARDS]);
    // Order does not matter: a hide never removes what another item puts at that layer.
    const both = withEquipment(DEFAULT_APPEARANCE, [
      { bottom: 'elven_guard.trousers' },
      HIGH_KNIGHT_LEGGUARDS,
    ]);

    expect(legs.bottom).toBeNull();
    expect(both.bottom).toBe('elven_guard.trousers');
  });

  it('takes off a base dress that an equipped top would clash with', () => {
    const gown = applyLayerChoice(DEFAULT_APPEARANCE, 'dress', '5');

    const look = withEquipment(gown, [HIGH_KNIGHT_CUIRASS]);

    expect([look.dress, look.top]).toEqual([null, 'high_knight.undershirt']);
    expect(gown.dress).toBe('5'); // the saved look itself is untouched
  });

  it('restores the base look when nothing is equipped', () => {
    expect(withEquipment(DEFAULT_APPEARANCE, [])).toEqual(DEFAULT_APPEARANCE);
  });

  it('picks the garment cut from the body', () => {
    const top = { top: 'monk.wrap_top' };
    const sourceOn = (body: string) =>
      renderedLayers(withEquipment({ ...DEFAULT_APPEARANCE, body }, [top])).find(
        (entry) => entry.layer === 'top',
      )?.source;

    expect([
      figureOf('female_buff'),
      figureOf('male_buff'),
      figureOf('16'),
      figureOf('elf'),
    ]).toEqual(['female', 'male', 'male', 'male']);
    expect(sourceOn('female_buff')).toBe(EQUIPMENT_PIECES['monk.wrap_top']?.images.female[0]);
    expect(sourceOn('7')).toBe(EQUIPMENT_PIECES['monk.wrap_top']?.images.male[0]);
  });

  it('gives every drawn image a unique key', () => {
    const look = withEquipment(DEFAULT_APPEARANCE, [HIGH_KNIGHT_CUIRASS, ELVEN_CAPE]);
    const keys = renderedLayers(look).map((entry) => entry.key);

    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('helpers', () => {
  it('lists options in the art numbering order', () => {
    expect(layerOptions('mouth').slice(0, 3)).toEqual(['1', '2', '3']);
    expect(layerOptions('body')).toHaveLength(32);
    expect(layerOptions('body').slice(-3)).toEqual(['elf', 'female_buff', 'male_buff']);
  });

  it('compares looks layer by layer', () => {
    expect(sameAppearance(DEFAULT_APPEARANCE, { ...DEFAULT_APPEARANCE })).toBe(true);
    expect(sameAppearance(DEFAULT_APPEARANCE, applyHairColor(DEFAULT_APPEARANCE, 'gray'))).toBe(
      false,
    );
  });
});

describe('itemThumbnail', () => {
  it('draws only the item, framed around all of its pieces', () => {
    const thumbnail = itemThumbnail(HIGH_KNIGHT_CUIRASS);
    const pieces = Object.values(HIGH_KNIGHT_CUIRASS).map((id) => EQUIPMENT_PIECES[id]!.bounds);

    expect(renderedLayers(thumbnail!.look).map((entry) => entry.layer)).toEqual([
      'top',
      'torso',
      'pauldrons',
      'pauldrons',
      'collar',
    ]);
    const { region } = thumbnail!;
    expect(region.width).toBe(region.height); // square tiles
    for (const box of pieces) {
      expect(box.x).toBeGreaterThanOrEqual(region.x);
      expect(box.y).toBeGreaterThanOrEqual(region.y);
      expect(box.x + box.width).toBeLessThanOrEqual(region.x + region.width);
      expect(box.y + box.height).toBeLessThanOrEqual(region.y + region.height);
    }
  });

  it('frames base clothing by its body region and has nothing for items without art', () => {
    const boots = itemThumbnail({ shoes: '3' });
    const feet = CHARACTER_REGIONS.feet;

    expect(renderedLayers(boots!.look).map((entry) => entry.layer)).toEqual(['shoes']);
    expect(boots!.region.y + boots!.region.height / 2).toBeCloseTo(feet.y + feet.height / 2);
    expect(itemThumbnail({})).toBeNull();
    expect(itemThumbnail({ wings: 'gone.wings' })).toBeNull();
  });
});
