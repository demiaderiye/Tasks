import { StyleSheet, Text, View } from 'react-native';

import type { SkillStanding } from '@/api/types';
import { ProgressBar } from '@/components/ProgressBar';
import { colors, spacing } from '@/constants/theme';

import { describeLevelProgress, levelProgressRatio } from '../progression';

export function SkillList({ skills }: { skills: readonly SkillStanding[] }) {
  return (
    <View style={styles.list}>
      {skills.map((skill) => (
        <View key={skill.skill} style={styles.row}>
          <View style={styles.header}>
            <Text style={styles.name}>{skill.name}</Text>
            <Text style={styles.level}>Lv {skill.progress.level}</Text>
          </View>
          <ProgressBar
            ratio={levelProgressRatio(skill.progress)}
            color={colors.primary}
            height={6}
            accessibilityLabel={`${skill.name}: ${describeLevelProgress(skill.progress)}`}
          />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.md },
  row: { gap: spacing.xs },
  header: { flexDirection: 'row', justifyContent: 'space-between' },
  name: { color: colors.text, fontWeight: '600' },
  level: { color: colors.textMuted, fontWeight: '600' },
});
