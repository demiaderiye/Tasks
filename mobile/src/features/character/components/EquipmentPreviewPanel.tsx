import { StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { colors, fontSizes, fontWeights, radius, spacing } from '@/constants/theme';

import type { CharacterLook } from '../appearance';
import { CharacterRenderer } from './CharacterRenderer';

export interface BonusComparison {
  /** "+1 STR" labels with the tried-on items instead of the current ones. */
  preview: string[];
  /** Only what changes ("+2 STR", "-1 DEX"). */
  change: string[];
}

interface EquipmentPreviewPanelProps {
  look: CharacterLook;
  /** Height of the full-body character (the whole character always fits). */
  size: number;
  accessibilityLabel: string;
  /** Bonuses of what is equipped now. */
  equipped: string[];
  /** Set while items are tried on. */
  comparison?: BonusComparison;
  onExpand: () => void;
  /** Shown while items are tried on. */
  onResetPreview?: () => void;
}

/** Pinned header: the character next to its equipment bonuses. */
export function EquipmentPreviewPanel({
  look,
  size,
  accessibilityLabel,
  equipped,
  comparison,
  onExpand,
  onResetPreview,
}: EquipmentPreviewPanelProps) {
  return (
    <View style={styles.panel}>
      <CharacterRenderer appearance={look} size={size} accessibilityLabel={accessibilityLabel} />
      <View style={styles.stats}>
        <BonusList title="Equipped" lines={equipped} empty="No bonuses" />
        {comparison ? (
          <>
            <BonusList title="With preview" lines={comparison.preview} empty="No bonuses" />
            <BonusList
              title="Change"
              lines={comparison.change}
              empty="No change"
              highlight
              testID="bonus-change"
            />
          </>
        ) : null}
        <Button label="Full screen" variant="secondary" onPress={onExpand} />
        {onResetPreview ? (
          <Button label="Reset preview" variant="secondary" onPress={onResetPreview} />
        ) : null}
      </View>
    </View>
  );
}

function BonusList({
  title,
  lines,
  empty,
  highlight = false,
  testID,
}: {
  title: string;
  lines: string[];
  empty: string;
  highlight?: boolean;
  testID?: string;
}) {
  return (
    <View testID={testID} accessible accessibilityLabel={`${title}: ${lines.join(', ') || empty}`}>
      <Text style={styles.title}>{title}</Text>
      {lines.length === 0 ? (
        <Text style={styles.muted}>{empty}</Text>
      ) : (
        <Text style={styles.lines}>
          {lines.map((line) => (
            <Text
              key={line}
              style={highlight && (line.startsWith('-') ? styles.worse : styles.better)}
            >
              {line}
              {'  '}
            </Text>
          ))}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    flexDirection: 'row',
    gap: spacing.md,
    backgroundColor: colors.chip,
    borderRadius: radius.lg,
    padding: spacing.sm,
  },
  stats: { flex: 1, gap: spacing.sm, justifyContent: 'center' },
  title: { color: colors.textMuted, fontSize: fontSizes.xs, fontWeight: fontWeights.bold },
  lines: { color: colors.text, fontSize: fontSizes.base, fontWeight: fontWeights.bold },
  muted: { color: colors.textMuted, fontSize: fontSizes.sm },
  better: { color: colors.success },
  worse: { color: colors.danger },
});
