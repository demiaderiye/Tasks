import { StyleSheet, Text, View } from 'react-native';

import type { CatalogEntry, CharacterSheet, IsoDateTime } from '@/api/types';
import { Button } from '@/components/Button';
import { ProgressBar } from '@/components/ProgressBar';
import { colors, radius, spacing, typography } from '@/constants/theme';

import { describeLevelProgress, levelProgressRatio } from '../progression';
import { AttributeList } from './AttributeList';
import { SkillList } from './SkillList';

interface CharacterDashboardProps {
  sheet: CharacterSheet;
  className: string;
  attributeDefinitions: readonly CatalogEntry[];
  fetchedAt: IsoDateTime;
  /** Served from the offline copy: allocation needs the server, so it is disabled. */
  fromCache: boolean;
  onAllocate: () => void;
  onOpenRewards: () => void;
}

export function CharacterDashboard({
  sheet,
  className,
  attributeDefinitions,
  fetchedAt,
  fromCache,
  onAllocate,
  onOpenRewards,
}: CharacterDashboardProps) {
  const updated = new Date(fetchedAt).toLocaleString();
  return (
    <View style={styles.container}>
      <View>
        <Text style={styles.name}>{sheet.name}</Text>
        <Text style={styles.subtitle}>
          {className} · Level {sheet.progress.level}
        </Text>
        <Text style={styles.muted}>
          {fromCache ? `Offline · showing data from ${updated}` : `Updated ${updated}`}
        </Text>
      </View>

      <View style={styles.card}>
        <ProgressBar
          ratio={levelProgressRatio(sheet.progress)}
          color={colors.primary}
          height={10}
          accessibilityLabel={`Experience: ${describeLevelProgress(sheet.progress)}`}
        />
        <Text style={styles.body}>{describeLevelProgress(sheet.progress)}</Text>
        <View style={styles.stats}>
          <Stat label="Total XP" value={sheet.progress.total_xp} />
          <Stat label="Gold" value={sheet.gold} />
          <Stat label="Unspent points" value={sheet.unspent_attribute_points} />
        </View>
      </View>

      {sheet.unspent_attribute_points > 0 ? (
        <View style={styles.callout}>
          <Text style={styles.body}>
            You have {sheet.unspent_attribute_points} attribute point(s) to spend.
          </Text>
          <Button label="Allocate points" disabled={fromCache} onPress={onAllocate} />
          {fromCache ? <Text style={styles.muted}>Connect to allocate points.</Text> : null}
        </View>
      ) : null}

      <Text style={styles.section}>Attributes</Text>
      <AttributeList values={sheet.attributes} definitions={attributeDefinitions} />

      <Text style={styles.section}>Skills</Text>
      <SkillList skills={sheet.skills} />

      <Button label="Reward history" variant="secondary" onPress={onOpenRewards} />
    </View>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <View style={styles.stat} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.muted}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.md },
  name: { ...typography.title, color: colors.text },
  subtitle: { ...typography.heading, color: colors.primary },
  muted: { color: colors.textMuted, fontSize: 13 },
  body: { color: colors.text },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  stats: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.xs },
  stat: { alignItems: 'center', flex: 1 },
  statValue: { color: colors.text, fontSize: 20, fontWeight: '700' },
  callout: {
    backgroundColor: colors.chip,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  section: { ...typography.heading, color: colors.text, marginTop: spacing.sm },
});
