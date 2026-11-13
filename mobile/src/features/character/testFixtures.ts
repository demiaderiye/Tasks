/** Shared progression fixtures for tests (a trimmed copy of the server catalog). */
import type {
  AppearanceFeature,
  AttributeValues,
  Catalog,
  CharacterSheet,
  LevelProgress,
  RewardSummary,
} from '@/api/types';

export const ZERO_ATTRIBUTES: AttributeValues = {
  strength: 0,
  dexterity: 0,
  vitality: 0,
  intelligence: 0,
  wisdom: 0,
  charisma: 0,
};

export const FIGHTER_ATTRIBUTES: AttributeValues = {
  strength: 8,
  dexterity: 4,
  vitality: 7,
  intelligence: 3,
  wisdom: 3,
  charisma: 5,
};

const APPEARANCE: AppearanceFeature[] = [
  {
    key: 'skin_tone',
    name: 'Skin tone',
    default: 'sand',
    options: [
      { key: 'sand', name: 'Sand', color: '#E8B998' },
      { key: 'umber', name: 'Umber', color: '#7A4B2E' },
    ],
  },
  {
    key: 'hairstyle',
    name: 'Hairstyle',
    default: 'short',
    options: [
      { key: 'short', name: 'Short', color: null },
      { key: 'curly', name: 'Curly', color: null },
    ],
  },
  {
    key: 'outfit',
    name: 'Outfit',
    default: 'class',
    options: [
      { key: 'class', name: 'Class colors', color: null },
      { key: 'robe', name: "Scholar's robe", color: '#3D3F8F' },
    ],
  },
];

export const CATALOG: Catalog = {
  classes: [
    {
      key: 'fighter',
      name: 'Fighter',
      description: 'A frontline warrior.',
      primary_attributes: ['strength', 'vitality'],
      starting_attributes: FIGHTER_ATTRIBUTES,
      proficient_skills: ['acrobatics', 'intimidation'],
      preferred_weapons: ['sword'],
      starting_items: ['iron_sword'],
      combat_role: 'Melee tank',
      theme_color: '#B0413E',
    },
    {
      key: 'mage',
      name: 'Mage',
      description: 'A scholar of arcane forces.',
      primary_attributes: ['wisdom', 'intelligence'],
      starting_attributes: {
        strength: 3,
        dexterity: 4,
        vitality: 4,
        intelligence: 7,
        wisdom: 8,
        charisma: 4,
      },
      proficient_skills: ['arcana', 'history'],
      preferred_weapons: ['staff'],
      starting_items: ['apprentice_staff'],
      combat_role: 'Ranged caster',
      theme_color: '#3D5AFE',
    },
  ],
  attributes: [
    { key: 'strength', name: 'Strength', description: 'Physical power.' },
    { key: 'dexterity', name: 'Dexterity', description: 'Speed and precision.' },
    { key: 'vitality', name: 'Vitality', description: 'Physical resilience.' },
    { key: 'intelligence', name: 'Intelligence', description: 'Reasoning and memory.' },
    { key: 'wisdom', name: 'Wisdom', description: 'Insight and willpower.' },
    { key: 'charisma', name: 'Charisma', description: 'Presence and persuasion.' },
  ],
  skills: [
    {
      key: 'acrobatics',
      name: 'Acrobatics',
      description: 'Training.',
      attribute: 'strength',
      icon: 'run',
    },
    {
      key: 'arcana',
      name: 'Arcana',
      description: 'Study.',
      attribute: 'wisdom',
      icon: 'book',
    },
  ],
  default_skill: 'investigation',
  proficiency_bonus: 2,
  appearance_version: 1,
  appearance: APPEARANCE,
  rarities: [
    { key: 'common', name: 'Common', color: '#8A8F98', rank: 1 },
    { key: 'rare', name: 'Rare', color: '#3B82F6', rank: 3 },
  ],
  slots: [
    { key: 'main_hand', name: 'Main hand' },
    { key: 'off_hand', name: 'Off hand' },
  ],
  items: [
    {
      key: 'iron_sword',
      name: 'Iron sword',
      description: 'Reliable.',
      category: 'weapon',
      rarity: 'common',
      slot: 'main_hand',
      weapon_category: 'sword',
      stackable: false,
      max_stack: 1,
      gold_value: 20,
      modifiers: { strength: 1 },
    },
    {
      key: 'oak_shield',
      name: 'Oak shield',
      description: 'Sturdy.',
      category: 'armor',
      rarity: 'rare',
      slot: 'off_hand',
      weapon_category: null,
      stackable: false,
      max_stack: 1,
      gold_value: 60,
      modifiers: { vitality: 2, dexterity: -1 },
    },
    {
      key: 'herb',
      name: 'Herb',
      description: 'A keepsake.',
      category: 'material',
      rarity: 'common',
      slot: null,
      weapon_category: null,
      stackable: true,
      max_stack: 99,
      gold_value: 1,
      modifiers: {},
    },
  ],
  chests: [
    {
      key: 'wooden',
      name: 'Wooden chest',
      description: 'Common finds.',
      gold_cost: 100,
      rolls: 1,
      version: 1,
      odds: [
        { item: 'herb', weight: 70, chance_percent: 70 },
        { item: 'oak_shield', weight: 30, chance_percent: 30 },
      ],
    },
  ],
  streak_milestones: {
    task: [{ length: 3, gold: 15 }],
    daily: [{ length: 3, gold: 25 }],
  },
  return_bonus: {
    inactivity_days: 7,
    multiplier: 1.5,
    completions: 3,
    duration_hours: 48,
    cooldown_days: 30,
    max_bonus_gold: 75,
  },
};

export function levelProgress(level: number, intoLevel: number, required: number): LevelProgress {
  return {
    level,
    total_xp: intoLevel,
    xp_into_level: intoLevel,
    xp_required_for_next_level: required,
    is_max_level: false,
  };
}

export const SHEET: CharacterSheet = {
  id: 'c1',
  name: 'Aria',
  character_class: 'fighter',
  ruleset_version: 2,
  appearance: { skin_tone: 'sand', hairstyle: 'short', outfit: 'class' },
  appearance_version: 1,
  progress: { ...levelProgress(2, 50, 282), total_xp: 150 },
  gold: 70,
  unspent_attribute_points: 3,
  attributes: FIGHTER_ATTRIBUTES,
  equipment_bonuses: { ...ZERO_ATTRIBUTES, strength: 1 },
  effective_attributes: { ...FIGHTER_ATTRIBUTES, strength: 9 },
  max_attribute_value: 100,
  skills: [
    {
      skill: 'acrobatics',
      name: 'Acrobatics',
      attribute: 'strength',
      proficient: true,
      effective_value: 7,
      progress: levelProgress(1, 25, 50),
    },
    {
      skill: 'arcana',
      name: 'Arcana',
      attribute: 'wisdom',
      proficient: false,
      effective_value: 2,
      progress: levelProgress(1, 0, 50),
    },
  ],
  return_bonus: null,
  created_at: '2026-11-12T15:00:00Z',
  updated_at: '2026-11-12T15:00:00Z',
};

export const GRANT: RewardSummary = {
  id: 'g1',
  kind: 'grant',
  source_type: 'task_completion',
  character_xp: 50,
  gold: 20,
  bonus_gold: 0,
  skill_xp: [{ skill: 'acrobatics', skill_xp: 25 }],
  level_before: 1,
  level_after: 1,
  leveled_up: false,
  attribute_points_awarded: 0,
  created_at: '2026-11-12T15:00:00Z',
};
