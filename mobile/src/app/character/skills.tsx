import { StyleSheet, Text } from 'react-native';

import { Screen } from '@/components/Screen';
import { colors } from '@/constants/theme';
import { CharacterGate } from '@/features/character/components/CharacterGate';
import { SkillList } from '@/features/character/components/SkillList';
import { useCatalog } from '@/features/character/hooks';

/** Every skill, grouped by its governing attribute. */
export default function SkillsScreen() {
  const catalog = useCatalog();
  const attributes = catalog.data?.attributes ?? [];
  const bonus = catalog.data?.proficiency_bonus;
  return (
    <CharacterGate>
      {({ sheet }) => (
        <Screen>
          <Text style={styles.muted}>
            A skill&apos;s value is half its attribute (including equipment) plus its level
            {bonus !== undefined ? `, plus ${bonus} when your class is proficient` : ''}.
          </Text>
          <SkillList skills={sheet.skills} attributes={attributes} />
        </Screen>
      )}
    </CharacterGate>
  );
}

const styles = StyleSheet.create({
  muted: { color: colors.textMuted },
});
