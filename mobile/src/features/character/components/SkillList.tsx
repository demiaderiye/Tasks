import { StyleSheet, Text, View } from 'react-native';

import { ATTRIBUTES, type CatalogEntry, type SkillStanding } from '@/api/types';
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

import { describeLevelProgress, levelProgressRatio } from '../progression';

interface SkillListProps {
  skills: readonly SkillStanding[];
  /** When given, skills are grouped under their governing attribute's name. */
  attributes?: readonly CatalogEntry[];
}

export function SkillList({ skills, attributes }: SkillListProps) {
  if (!attributes) {
    return (
      <View style={styles.list}>
        {skills.map((skill) => (
          <SkillRow key={skill.skill} skill={skill} />
        ))}
      </View>
    );
  }
  const names = new Map(attributes.map((attribute) => [attribute.key, attribute.name]));
  return (
    <View style={styles.list}>
      {ATTRIBUTES.map((attribute) => {
        const group = skills.filter((skill) => skill.attribute === attribute);
        if (group.length === 0) return null;
        return (
          <View key={attribute} style={styles.group}>
            <Text style={styles.groupTitle}>{names.get(attribute) ?? attribute}</Text>
            {group.map((skill) => (
              <SkillRow key={skill.skill} skill={skill} />
            ))}
          </View>
        );
      })}
    </View>
  );
}

function SkillRow({ skill }: { skill: SkillStanding }) {
  return (
    <View style={styles.row}>
      <View style={styles.header}>
        <Text style={styles.name}>
          {skill.name}
          {skill.proficient ? <Text style={styles.badge}> · Proficient</Text> : null}
        </Text>
        <Text style={styles.level}>
          Lv {skill.progress.level}
          {skill.effective_value !== null ? ` · ${skill.effective_value}` : ''}
        </Text>
      </View>
      <ProgressBar
        ratio={levelProgressRatio(skill.progress)}
        color={colors.primary}
        height={6}
        accessibilityLabel={`${skill.name}${
          skill.effective_value !== null ? `, value ${skill.effective_value}` : ''
        }: ${describeLevelProgress(skill.progress)}`}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.md },
  group: {
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: borderWidths.thin,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  groupTitle: { ...typography.heading, color: colors.text },
  row: { gap: spacing.xs },
  header: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  name: { color: colors.text, fontWeight: fontWeights.semibold, flexShrink: 1 },
  badge: { color: colors.success, fontWeight: fontWeights.semibold, fontSize: fontSizes.sm },
  level: { color: colors.textMuted, fontWeight: fontWeights.semibold },
});
