import { StyleSheet, Text, View } from 'react-native';

import type { Catalog, CharacterSheet, IsoDateTime, StreakStatus } from '@/api/types';
import { Button } from '@/components/Button';
import { ProgressBar } from '@/components/ProgressBar';
import {
  borderWidths,
  colors,
  fontSizes,
  fontWeights,
  radius,
  spacing,
  typography,
} from '@/constants/theme';

import type { CharacterLook } from '../appearance';
import { describeLevelProgress, levelProgressRatio } from '../progression';
import { AttributeList } from './AttributeList';
import { CharacterRenderer } from './CharacterRenderer';
import { SkillList } from './SkillList';
import { DailyStreakCard, ReturnBonusBanner } from './StreakCard';

export type CharacterLink =
  'allocate' | 'rewards' | 'skills' | 'inventory' | 'chests' | 'appearance';

interface CharacterDashboardProps {
  sheet: CharacterSheet;
  /** Undefined until the catalog loads (or when it was never cached offline). */
  catalog: Catalog | undefined;
  /** The saved appearance with equipped items' art applied (see `withEquipment`). */
  look: CharacterLook;
  dailyStreak: StreakStatus | undefined;
  fetchedAt: IsoDateTime;
  /** Served from the offline copy: server actions (allocation, chests...) are disabled. */
  fromCache: boolean;
  onOpen: (link: CharacterLink) => void;
}

export function CharacterDashboard({
  sheet,
  catalog,
  look,
  dailyStreak,
  fetchedAt,
  fromCache,
  onOpen,
}: CharacterDashboardProps) {
  const updated = new Date(fetchedAt).toLocaleString();
  const className =
    catalog?.classes.find((definition) => definition.key === sheet.character_class)?.name ??
    sheet.character_class;
  const proficient = sheet.skills.filter((skill) => skill.proficient);

  return (
    <View style={styles.container}>
      <View style={styles.hero}>
        <View style={styles.figure}>
          <CharacterRenderer
            appearance={look}
            size={HERO_SIZE}
            accessibilityLabel={`${sheet.name}, ${className}`}
          />
        </View>
        <View style={styles.heroText}>
          <Text style={styles.name}>{sheet.name}</Text>
          <Text style={styles.subtitle}>
            {className} · Level {sheet.progress.level}
          </Text>
          <Text style={styles.muted}>
            {fromCache ? `Offline · showing data from ${updated}` : `Updated ${updated}`}
          </Text>
        </View>
      </View>

      {sheet.return_bonus ? <ReturnBonusBanner bonus={sheet.return_bonus} /> : null}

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

      {dailyStreak ? <DailyStreakCard status={dailyStreak} /> : null}

      {sheet.unspent_attribute_points > 0 ? (
        <View style={styles.callout}>
          <Text style={styles.body}>
            You have {sheet.unspent_attribute_points} attribute point(s) to spend.
          </Text>
          <Button label="Allocate points" disabled={fromCache} onPress={() => onOpen('allocate')} />
          {fromCache ? <Text style={styles.muted}>Connect to allocate points.</Text> : null}
        </View>
      ) : null}

      <Text style={styles.section}>Attributes</Text>
      <AttributeList
        values={sheet.attributes}
        bonuses={sheet.equipment_bonuses}
        definitions={catalog?.attributes ?? []}
      />

      <Text style={styles.section}>Proficient skills</Text>
      <SkillList skills={proficient} />
      <Button label="All skills" variant="secondary" onPress={() => onOpen('skills')} />

      <View style={styles.links}>
        <Button label="Equipment" variant="secondary" onPress={() => onOpen('inventory')} />
        <Button label="Chests" variant="secondary" onPress={() => onOpen('chests')} />
        <Button
          label="Customize appearance"
          variant="secondary"
          disabled={fromCache}
          onPress={() => onOpen('appearance')}
        />
        <Button label="Reward history" variant="secondary" onPress={() => onOpen('rewards')} />
      </View>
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

/** Full-body height: prominent without pushing the stats off screen. */
const HERO_SIZE = 200;

const styles = StyleSheet.create({
  container: { gap: spacing.md },
  hero: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  figure: { backgroundColor: colors.chip, borderRadius: radius.lg, padding: spacing.xs },
  heroText: { flex: 1, gap: spacing.xxs },
  name: { ...typography.title, color: colors.text },
  subtitle: { ...typography.heading, color: colors.primary },
  muted: { color: colors.textMuted, fontSize: fontSizes.sm },
  body: { color: colors.text },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: borderWidths.thin,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  stats: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.xs },
  stat: { alignItems: 'center', flex: 1 },
  statValue: { color: colors.text, fontSize: fontSizes.display, fontWeight: fontWeights.bold },
  callout: {
    backgroundColor: colors.chip,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  section: { ...typography.heading, color: colors.text, marginTop: spacing.sm },
  links: { gap: spacing.sm, marginTop: spacing.sm },
});
