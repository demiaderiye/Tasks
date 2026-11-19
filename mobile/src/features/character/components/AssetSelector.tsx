import { memo, useCallback } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View, type ListRenderItem } from 'react-native';

import { colors, fontSizes, fontWeights, radius, spacing } from '@/constants/theme';

import type { CharacterLook } from '../appearance';
import { CHARACTER_REGIONS, CharacterRenderer, type CharacterRegion } from './CharacterRenderer';

export interface SelectorOption<Value> {
  value: Value;
  label: string;
  /** The whole look with this option applied: thumbnails show it in context. */
  preview: CharacterLook;
}

interface AssetSelectorProps<Value> {
  options: readonly SelectorOption<Value>[];
  selected: Value;
  onSelect: (value: Value) => void;
  region: CharacterRegion;
  accessibilityLabel: string;
  disabled?: boolean;
}

const THUMBNAIL_HEIGHT = 72;
const ITEM_GAP = spacing.sm;

/**
 * Horizontal, windowed list of option thumbnails. Only a handful of thumbnails are
 * mounted at a time (each is a small renderer of bundled images), so long categories
 * such as mouths or hairstyles stay smooth on Android.
 */
export function AssetSelector<Value extends string | null>({
  options,
  selected,
  onSelect,
  region,
  accessibilityLabel,
  disabled = false,
}: AssetSelectorProps<Value>) {
  const frame = CHARACTER_REGIONS[region];
  const itemWidth = (frame.width / frame.height) * THUMBNAIL_HEIGHT + 2 * BORDER;
  const renderItem = useCallback<ListRenderItem<SelectorOption<Value>>>(
    ({ item }) => (
      <OptionThumbnail
        option={item}
        selected={item.value === selected}
        region={region}
        disabled={disabled}
        onSelect={onSelect}
      />
    ),
    [selected, region, disabled, onSelect],
  );

  return (
    <FlatList
      horizontal
      accessibilityLabel={accessibilityLabel}
      data={options}
      keyExtractor={(item) => item.value ?? 'none'}
      renderItem={renderItem}
      extraData={selected}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.list}
      initialNumToRender={6}
      maxToRenderPerBatch={6}
      windowSize={3}
      removeClippedSubviews
      getItemLayout={(_, index) => ({
        length: itemWidth + ITEM_GAP,
        offset: (itemWidth + ITEM_GAP) * index,
        index,
      })}
    />
  );
}

const BORDER = 2;

interface OptionThumbnailProps<Value> {
  option: SelectorOption<Value>;
  selected: boolean;
  region: CharacterRegion;
  disabled: boolean;
  onSelect: (value: Value) => void;
}

const OptionThumbnail = memo(function OptionThumbnail<Value>({
  option,
  selected,
  region,
  disabled,
  onSelect,
}: OptionThumbnailProps<Value>) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={option.label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={() => onSelect(option.value)}
      style={[styles.item, selected && styles.selected]}
    >
      <View style={styles.thumbnail}>
        <CharacterRenderer appearance={option.preview} size={THUMBNAIL_HEIGHT} region={region} />
      </View>
      <Text style={[styles.caption, selected && styles.captionSelected]} numberOfLines={1}>
        {option.label}
      </Text>
    </Pressable>
  );
}) as <Value>(props: OptionThumbnailProps<Value>) => React.JSX.Element;

const styles = StyleSheet.create({
  list: { gap: ITEM_GAP, paddingVertical: spacing.xs },
  item: {
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: BORDER,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  selected: { borderColor: colors.primary },
  thumbnail: { backgroundColor: colors.chip },
  caption: { color: colors.textMuted, fontSize: fontSizes.xs, paddingVertical: spacing.xxs },
  captionSelected: { color: colors.primary, fontWeight: fontWeights.bold },
});
