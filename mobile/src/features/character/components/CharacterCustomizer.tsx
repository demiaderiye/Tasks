import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ChoiceChips } from '@/components/ChoiceChips';
import { colors, fontSizes, fontWeights, radius, spacing } from '@/constants/theme';

import {
  HAIR_COLORS,
  REQUIRED_LAYERS,
  applyHairColor,
  applyLayerChoice,
  layerOptions,
  withEquipment,
  type AppearanceLayer,
  type CharacterAppearance,
  type CharacterLook,
  type HairColor,
  type ItemLook,
} from '../appearance';
import { AssetSelector, type SelectorOption } from './AssetSelector';
import { CharacterRenderer, type CharacterRegion } from './CharacterRenderer';

interface CategoryDefinition {
  label: string;
  /** Singular noun for option labels and "No …" (e.g. "No beard"). */
  noun: string;
  region: CharacterRegion;
  /** Hair layers also offer the shared hair color. */
  hair: boolean;
  /** Base clothing: shown without equipment, which would otherwise hide it. */
  clothing: boolean;
}

// Keyed by every layer, so a layer added to the art fails type checking until it has a tab.
const CATEGORIES: Record<AppearanceLayer, CategoryDefinition> = {
  body: { label: 'Body', noun: 'skin tone', region: 'bust', hair: false, clothing: false },
  eyelashes: { label: 'Eyes', noun: 'eye shape', region: 'face', hair: false, clothing: false },
  pupils: { label: 'Eye color', noun: 'eye color', region: 'face', hair: false, clothing: false },
  eyebrows: { label: 'Eyebrows', noun: 'eyebrows', region: 'face', hair: false, clothing: false },
  mouth: { label: 'Mouth', noun: 'mouth', region: 'face', hair: false, clothing: false },
  beard: {
    label: 'Facial hair',
    noun: 'facial hair',
    region: 'face',
    hair: false,
    clothing: false,
  },
  hair: { label: 'Hair', noun: 'hair', region: 'head', hair: true, clothing: false },
  bangs: { label: 'Bangs', noun: 'bangs', region: 'head', hair: true, clothing: false },
  hair_back: { label: 'Back hair', noun: 'back hair', region: 'bust', hair: true, clothing: false },
  hair_bonus: {
    label: 'Hair extras',
    noun: 'hair extra',
    region: 'bust',
    hair: true,
    clothing: false,
  },
  top: { label: 'Top', noun: 'top', region: 'torso', hair: false, clothing: true },
  bottom: { label: 'Bottom', noun: 'bottom', region: 'legs', hair: false, clothing: true },
  dress: { label: 'Dress', noun: 'dress', region: 'outfit', hair: false, clothing: true },
  gloves: { label: 'Gloves', noun: 'gloves', region: 'torso', hair: false, clothing: true },
  shoes: { label: 'Shoes', noun: 'shoes', region: 'feet', hair: false, clothing: true },
};

/** Options named in the art instead of numbered (the named bodies). */
const NAMED_OPTION_LABELS: Readonly<Record<string, string>> = {
  elf: 'Elf',
  female_buff: 'Athletic',
  male_buff: 'Muscular',
};

function optionLabel(category: CategoryDefinition, option: string): string {
  return NAMED_OPTION_LABELS[option] ?? `${capitalize(category.noun)} ${option}`;
}

/** Tab order: face first, then hair, then clothes (stacking order lives in the registry). */
export const CATEGORY_ORDER: readonly AppearanceLayer[] = [
  'body',
  'eyelashes',
  'pupils',
  'eyebrows',
  'mouth',
  'beard',
  'hair',
  'bangs',
  'hair_back',
  'hair_bonus',
  'top',
  'bottom',
  'dress',
  'gloves',
  'shoes',
];

const HAIR_COLOR_LABELS: Record<HairColor, string> = {
  dark_brown: 'Dark brown',
  ginger: 'Ginger',
  red: 'Red',
  light_brown: 'Light brown',
  blonde: 'Blonde',
  black: 'Black',
  white: 'White',
  gray: 'Gray',
};

interface CharacterCustomizerProps {
  value: CharacterAppearance;
  onChange: (appearance: CharacterAppearance) => void;
  /** Art of the items worn over the appearance (equipped, or a class's starting outfit). */
  itemLooks?: readonly ItemLook[];
  /** Height of the full-body preview. */
  previewSize?: number;
  disabled?: boolean;
}

/** Live full-body preview above a category picker and its option thumbnails. */
export function CharacterCustomizer({
  value,
  onChange,
  itemLooks = NO_ITEMS,
  previewSize = 260,
  disabled = false,
}: CharacterCustomizerProps) {
  const [layer, setLayer] = useState<AppearanceLayer>('body');
  const category = CATEGORIES[layer];
  const dressed = useCallback(
    (appearance: CharacterAppearance): CharacterLook =>
      category.clothing ? appearance : withEquipment(appearance, itemLooks),
    [category.clothing, itemLooks],
  );

  const layerChoices = useMemo<SelectorOption<string | null>[]>(
    () => [
      ...(REQUIRED_LAYERS.has(layer)
        ? []
        : [
            {
              value: null,
              label: `No ${category.noun}`,
              preview: dressed(applyLayerChoice(value, layer, null)),
            },
          ]),
      ...layerOptions(layer).map((option) => ({
        value: option,
        label: optionLabel(category, option),
        preview: dressed(applyLayerChoice(value, layer, option)),
      })),
    ],
    [value, layer, category, dressed],
  );

  const hairColorChoices = useMemo<SelectorOption<HairColor>[]>(() => {
    // Show the color on hair even while this layer is empty.
    const sample = value.hair === null ? applyLayerChoice(value, 'hair', '1') : value;
    return HAIR_COLORS.map((color) => ({
      value: color,
      label: HAIR_COLOR_LABELS[color],
      preview: dressed(applyHairColor(sample, color)),
    }));
  }, [value, dressed]);

  const selectOption = useCallback(
    (option: string | null) => onChange(applyLayerChoice(value, layer, option)),
    [onChange, value, layer],
  );
  const selectHairColor = useCallback(
    (color: HairColor) => onChange(applyHairColor(value, color)),
    [onChange, value],
  );

  return (
    <View style={styles.container}>
      <View style={styles.preview} testID="character-preview">
        <CharacterRenderer
          appearance={dressed(value)}
          size={previewSize}
          accessibilityLabel="Character preview"
        />
      </View>
      <ChoiceChips
        scrollable
        options={CATEGORY_ORDER.map((key) => ({ value: key, label: CATEGORIES[key].label }))}
        isSelected={(key) => key === layer}
        onPress={setLayer}
      />
      {category.hair ? (
        <>
          <Text style={styles.heading}>Hair color</Text>
          <AssetSelector
            options={hairColorChoices}
            selected={value.hair_color}
            onSelect={selectHairColor}
            region="head"
            accessibilityLabel="Hair colors"
            disabled={disabled}
          />
        </>
      ) : null}
      <Text style={styles.heading}>{category.label}</Text>
      <AssetSelector
        options={layerChoices}
        selected={value[layer]}
        onSelect={selectOption}
        region={category.region}
        accessibilityLabel={`${category.label} options`}
        disabled={disabled}
      />
      {layer === 'dress' ? (
        <Text style={styles.hint}>
          A dress replaces the top; bodysuits can be worn with a bottom.
        </Text>
      ) : null}
      {category.clothing && itemLooks.length > 0 ? (
        <Text style={styles.hint}>
          Shown without your outfit: equipped items are worn over these clothes.
        </Text>
      ) : null}
    </View>
  );
}

const NO_ITEMS: readonly ItemLook[] = [];

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const styles = StyleSheet.create({
  container: { gap: spacing.sm },
  preview: {
    alignItems: 'center',
    backgroundColor: colors.chip,
    borderRadius: radius.lg,
    paddingVertical: spacing.sm,
  },
  heading: { color: colors.text, fontWeight: fontWeights.semibold },
  hint: { color: colors.textMuted, fontSize: fontSizes.sm },
});
