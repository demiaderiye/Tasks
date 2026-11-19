/**
 * Character art metadata: where each PNG sits in the stack and how files group into
 * options. Read by generate-character-assets.mjs, which validates it against the files
 * and writes the app registry plus the server manifest.
 *
 * This file describes ARTWORK only. Game rules (which item shows which pieces, who owns
 * what, chest odds, stats) live on the server: backend/apps/progression/items.py.
 *
 * Adding an outfit set: put its PNGs in assets/characters/<folder>/, add an entry to
 * OUTFIT_SETS (every PNG must be used by a piece or listed under `unused`), run
 * `npm run generate:character-assets`, then define the items that use the new pieces.
 * The renderer needs no change.
 *
 * Audit (2026-11-14, docs/architecture.md §10): every PNG is 444x700 RGBA on one shared
 * canvas, so all layers stack at the same origin. All bodies share one silhouette.
 */

/** Folder (inside assets/characters/) of the customizable base layers. */
export const BASE_SET_FOLDER = 'base_set';

/** Hair color letters as they appear in the base set, named after the art. */
export const HAIR_COLORS = [
  ['', 'dark_brown'],
  ['b', 'ginger'],
  ['c', 'red'],
  ['d', 'light_brown'],
  ['e', 'blonde'],
  ['f', 'black'],
  ['g', 'white'],
  ['h', 'gray'],
];

/**
 * Every layer position, bottom to top. The order was chosen by composing the art (all
 * base layers and all nine outfit sets): capes hang behind the back hair; underwear and
 * shoes sit under trouser hems; shin guards over trousers and boots; belts and hip armor
 * over the top's hem; coats and breastplates over belts; a held sword under the gloved
 * fingers that grip it; collars and cape fronts over pauldrons; front hair over all.
 *
 * Base layers have a `folder` in the base set (`source`: 'plain' = <n>.png in the folder,
 * 'colored' = garments in its color subfolder, 'hair' = <style><letter>.png in its color
 * subfolder) and are what players customize. Positions without a folder are filled only
 * by equipment. `clothing` base layers may also be filled (or hidden) by equipment.
 */
export const POSITIONS = [
  { key: 'back' },
  { key: 'hair_back', folder: 'hair_back', source: 'hair', required: false },
  {
    key: 'body',
    folder: 'body',
    source: 'plain',
    required: true,
    // Named bodies besides the numbered skin tones (the other named files are masks).
    named: ['elf', 'female_buff', 'male_buff'],
  },
  { key: 'pupils', folder: 'PUPILS', source: 'plain', required: true },
  { key: 'eyelashes', folder: 'EYELASHES', source: 'plain', required: true },
  { key: 'eyebrows', folder: 'EYEBROWS', source: 'plain', required: false },
  { key: 'beard', folder: 'BEARD', source: 'plain', required: false },
  { key: 'mouth', folder: 'MOUTH', source: 'plain', required: true },
  { key: 'underwear' },
  { key: 'shoes', folder: 'shoes', source: 'colored', required: false, clothing: true },
  { key: 'dress', folder: 'dress', source: 'colored', required: false, clothing: true },
  { key: 'bottom', folder: 'bottom', source: 'colored', required: false, clothing: true },
  { key: 'shins' },
  { key: 'top', folder: 'top', source: 'colored', required: false, clothing: true },
  { key: 'hips' },
  { key: 'belt' },
  { key: 'torso' },
  { key: 'sleeves' },
  { key: 'bracers' },
  { key: 'weapon' },
  { key: 'gloves', folder: 'gloves', source: 'colored', required: false, clothing: true },
  { key: 'pauldrons' },
  { key: 'collar' },
  { key: 'mantle' },
  { key: 'neck' },
  { key: 'hair_bonus', folder: 'hair_bonus', source: 'hair', required: false },
  { key: 'hair', folder: 'hair', source: 'hair', required: false },
  { key: 'bangs', folder: 'bangs', source: 'hair', required: false },
];

/** Dresses that are bodysuits (checked against the art): they can be worn with a bottom. */
export const BODYSUIT_DRESSES = ['3', '4'];

/** Deterministic fallback look (base layers only). */
export const DEFAULT_APPEARANCE = {
  hair_color: 'dark_brown',
  hair_back: null,
  body: '16',
  pupils: '3',
  eyelashes: '3',
  eyebrows: '3',
  beard: null,
  mouth: '1',
  shoes: '2',
  dress: null,
  bottom: '1',
  top: '12',
  gloves: null,
  hair_bonus: null,
  hair: '1',
  bangs: null,
};

/**
 * Cuts of figure-fitted garments. Some pieces come as a fitted (`female`) and a straight
 * (`male`) cut that differ only in chest shading; the body picks the cut automatically.
 */
export const FIGURES = ['female', 'male'];

/** Bodies drawn with a figure of their own. */
export const BODY_FIGURES = { female_buff: 'female', male_buff: 'male' };

/** The numbered skin tones and the elf have a flat, neutral chest: the straight cut. */
export const DEFAULT_FIGURE = 'male';

/**
 * Outfit sets: equipment art outside the base set. Piece id = "<set>.<piece>"; internal
 * names are spelled correctly even where a file name is not (sholder, underware).
 * `files`: one file, several files drawn together at the same position (left + right),
 * or `{female, male}` cuts (each a file or a list).
 */
export const OUTFIT_SETS = {
  knight: {
    folder: 'knight_set',
    pieces: {
      // The armor top includes its own gauntlets.
      armor: { layer: 'top', files: 'knight_armor_top.png' },
      breeches: { layer: 'bottom', files: 'knight_bottom.png' },
      tasset_belt: { layer: 'belt', files: 'knight_ceinture.png' },
      sabatons: { layer: 'shoes', files: 'knight_shoes.png' },
    },
  },
  ranger: {
    folder: 'ranger_set',
    pieces: {
      jerkin: { layer: 'top', files: 'ranger_top.png' },
      trousers: { layer: 'bottom', files: 'ranger_bottom.png' },
      boots: { layer: 'shoes', files: 'ranger_shoes.png' },
      scarf: { layer: 'neck', files: 'ranger_scarf.png' },
    },
  },
  rogue: {
    folder: 'rogue_set',
    pieces: {
      coat: { layer: 'top', files: 'rogue_top.png' },
      trousers: { layer: 'bottom', files: 'rogue_bottom.png' },
      boots: { layer: 'shoes', files: 'rogue_shoes.png' },
      cape: { layer: 'back', files: 'rogue_cape_back.png' },
      cape_collar: { layer: 'mantle', files: 'rogue_cape.png' },
    },
  },
  mage: {
    folder: 'mage_set',
    pieces: {
      vest: { layer: 'top', files: 'mage_top.png' },
      jacket: { layer: 'torso', files: 'mage_veste.png' },
      // Belted coat tails ("ceinture").
      sash: { layer: 'belt', files: 'mage_ceinture.png' },
      trousers: { layer: 'bottom', files: 'mage_bottom.png' },
      boots: { layer: 'shoes', files: 'mage_shoes.png' },
      cape: { layer: 'back', files: 'mage_cape.png' },
      cape_mantle: { layer: 'mantle', files: 'mage_capetop.png' },
    },
  },
  summoner: {
    folder: 'summoner_set',
    pieces: {
      tunic: { layer: 'top', files: 'summoner_top.png' },
      trousers: { layer: 'bottom', files: 'summoner_bottom.png' },
      boots: { layer: 'shoes', files: 'summoner_shoes.png' },
      gloves: { layer: 'gloves', files: 'summoner_gloves.png' },
      cape: { layer: 'back', files: 'summoner_cape.png' },
      // Shoulder mantle ("veste").
      mantle: { layer: 'mantle', files: 'summoner_veste.png' },
    },
  },
  monk: {
    folder: 'monk_set',
    pieces: {
      wrap_top: { layer: 'top', files: { female: 'top_female.png', male: 'top_male.png' } },
      trousers: { layer: 'bottom', files: 'monk_bottom.png' },
    },
  },
  elven_guard: {
    folder: 'elven_guard_set',
    pieces: {
      undershirt: {
        layer: 'top',
        files: { female: 'female_underware_top.png', male: 'male_underware_top.png' },
      },
      coat: { layer: 'torso', files: { female: 'coat_female.png', male: 'coat_male.png' } },
      trousers: { layer: 'bottom', files: 'bottoms.png' },
      boots: { layer: 'shoes', files: 'boots.png' },
      belt: { layer: 'belt', files: 'belt.png' },
      gloves: { layer: 'gloves', files: 'gloves_b.png' },
      cape: { layer: 'back', files: 'cape_back.png' },
      cape_mantle: { layer: 'mantle', files: 'cape_front.png' },
    },
    unused: {
      'gloves.png':
        'Earlier copy of gloves_b.png, which adds the 84 pixels that close a gap at the forearm.',
    },
  },
  high_knight: {
    folder: 'high_knight_set',
    pieces: {
      undershirt: {
        layer: 'top',
        files: { female: 'top_undershirt_f.png', male: 'top_undershirt_m.png' },
      },
      breastplate: { layer: 'torso', files: 'chest_plate.png' },
      gorget: { layer: 'collar', files: 'neck_guard.png' },
      pauldrons: {
        layer: 'pauldrons',
        files: ['left_sholder_guard.png', 'right_sholder_guard.png'],
      },
      gauntlets: { layer: 'gloves', files: ['left_glove.png', 'right_glove.png'] },
      vambraces: { layer: 'bracers', files: ['left_arm_guard.png', 'right_arm_guard.png'] },
      // Full black under-suit, drawn under the boots.
      bodysuit: {
        layer: 'underwear',
        files: { female: 'underware_female.png', male: 'underware_male.png' },
      },
      tassets: { layer: 'hips', files: 'waist_guard.png' },
      sabatons: { layer: 'shoes', files: 'boots.png' },
      greaves: { layer: 'shins', files: 'shin_guard.png' },
      sword: { layer: 'weapon', files: 'sword.png' },
    },
  },
  mountain_guard: {
    folder: 'mountain_guard_set',
    pieces: {
      top: { layer: 'top', files: { female: 'top_f.png', male: 'top_m.png' } },
      sleeves: { layer: 'sleeves', files: ['left_arm.png', 'right_arm.png'] },
      underwear: { layer: 'underwear', files: 'underware.png' },
      loincloth: { layer: 'bottom', files: 'bottom.png' },
      tassets: { layer: 'hips', files: 'waist_guard.png' },
      sandals: { layer: 'shoes', files: 'shoes.png' },
      greaves: { layer: 'shins', files: 'shin_guard_1.png' },
      belt: { layer: 'belt', files: 'belt.png' },
      necklace: { layer: 'neck', files: 'necklace.png' },
    },
  },
};
