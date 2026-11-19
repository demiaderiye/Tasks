import { describe, expect, it, jest } from '@jest/globals';
// React Native Testing Library v14: render and events are async (React 19 concurrent rendering).
import { fireEvent, render, screen, within } from '@testing-library/react-native';

import { DEFAULT_APPEARANCE, sanitizeAppearance } from '../appearance';
import { EQUIPMENT_PIECES } from '../assets/generatedAssetRegistry';
import { chestOddsViews } from '../items';
import { CATALOG, SHEET, ZERO_ATTRIBUTES } from '../testFixtures';
import { AttributeList } from './AttributeList';
import { CharacterCreationForm } from './CharacterCreationForm';
import { CharacterDashboard } from './CharacterDashboard';
import { ChestCard } from './ChestCard';
import { LevelUpBanner } from './LevelUpBanner';
import { SkillList } from './SkillList';

describe('CharacterCreationForm', () => {
  it('shows the chosen class details and submits a trimmed name with the appearance', async () => {
    const onSubmit = jest.fn();
    await render(
      <CharacterCreationForm catalog={CATALOG} submitting={false} onSubmit={onSubmit} />,
    );

    await fireEvent.changeText(screen.getByLabelText('Name'), '  Lyra ');
    await fireEvent.press(screen.getByRole('radio', { name: 'Mage' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Hair' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Hair 3' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Create hero' }));

    expect(screen.getByLabelText('Wisdom 8')).toBeTruthy();
    // Names come from the catalog; keys it does not know are shown as-is.
    expect(screen.getByText('Proficient: Arcana, history')).toBeTruthy();
    expect(onSubmit).toHaveBeenCalledWith({
      name: 'Lyra',
      character_class: 'mage',
      // Only the base look is sent: the class outfit is equipment the server grants.
      appearance: { ...DEFAULT_APPEARANCE, hair: '3' },
    });
  });

  it('dresses the preview in the chosen class starting outfit', async () => {
    await render(
      <CharacterCreationForm catalog={CATALOG} submitting={false} onSubmit={jest.fn()} />,
    );

    await fireEvent.press(screen.getByRole('radio', { name: 'Fighter' }));

    const top = within(screen.getByTestId('character-preview')).getByTestId('character-layer-top');
    expect(top.props.source).toBe(EQUIPMENT_PIECES['knight.armor']?.images.male[0]);
    expect(screen.getByText("Starting gear: Iron sword, Knight's Armor")).toBeTruthy();
  });

  it('does not submit without a valid name and class', async () => {
    const onSubmit = jest.fn();
    await render(
      <CharacterCreationForm catalog={CATALOG} submitting={false} onSubmit={onSubmit} />,
    );

    await fireEvent.changeText(screen.getByLabelText('Name'), '7');
    await fireEvent.press(screen.getByRole('button', { name: 'Create hero' }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('Use at least 2 characters.')).toBeTruthy();
    expect(screen.getByText('Choose a class.')).toBeTruthy();
  });

  it('shows the server error', async () => {
    await render(
      <CharacterCreationForm
        catalog={CATALOG}
        submitting={false}
        serverError="Unable to reach the server."
        onSubmit={jest.fn()}
      />,
    );

    expect(screen.getByText('Unable to reach the server.')).toBeTruthy();
  });
});

describe('CharacterDashboard', () => {
  const props = {
    sheet: SHEET,
    catalog: CATALOG,
    look: sanitizeAppearance(SHEET.appearance),
    dailyStreak: { current: 2, longest: 5, next_milestone: { length: 3, gold: 25 } },
    fetchedAt: '2026-11-12T15:00:00Z',
  };

  it('shows portrait, level, gold, streak and equipment bonuses', async () => {
    await render(<CharacterDashboard {...props} fromCache={false} onOpen={jest.fn()} />);

    expect(screen.getByText('Fighter · Level 2')).toBeTruthy();
    expect(screen.getByRole('image', { name: 'Aria, Fighter' })).toBeTruthy();
    expect(screen.getAllByText('50 / 282 XP to level 3').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Gold: 70')).toBeTruthy();
    expect(screen.getByText('2 perfect days')).toBeTruthy();
    expect(screen.getByText(/next milestone \+25 gold in 1 more/)).toBeTruthy();
    expect(screen.getByLabelText('Strength 9, including 1 from equipment')).toBeTruthy();
  });

  it('opens allocation and the other hero screens', async () => {
    const onOpen = jest.fn();
    await render(<CharacterDashboard {...props} fromCache={false} onOpen={onOpen} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Allocate points' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Chests' }));

    expect(onOpen.mock.calls).toEqual([['allocate'], ['chests']]);
  });

  it('marks cached data as offline and disables server actions', async () => {
    const onOpen = jest.fn();
    await render(<CharacterDashboard {...props} fromCache onOpen={onOpen} />);

    expect(screen.getByText(/^Offline · showing data from/)).toBeTruthy();
    expect(screen.getByText('Connect to allocate points.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Allocate points' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Customize appearance' }));

    expect(onOpen).not.toHaveBeenCalled();
  });

  it('shows the welcome-back bonus and hides allocation without unspent points', async () => {
    await render(
      <CharacterDashboard
        {...props}
        sheet={{
          ...SHEET,
          unspent_attribute_points: 0,
          return_bonus: {
            id: 'b1',
            granted_at: '2026-11-12T15:00:00Z',
            expires_at: '2026-11-14T15:00:00Z',
            multiplier: 1.5,
            completions_total: 3,
            completions_used: 1,
            completions_remaining: 2,
            max_bonus_gold: 75,
            bonus_gold_awarded: 10,
          },
        }}
        fromCache={false}
        onOpen={jest.fn()}
      />,
    );

    expect(screen.getByText(/^Welcome back! ×1.5 gold on your next 2 task/)).toBeTruthy();
    expect(screen.getByText(/up to 65 extra gold/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Allocate points' })).toBeNull();
  });
});

describe('SkillList', () => {
  it('groups skills by attribute and marks proficiency', async () => {
    await render(<SkillList skills={SHEET.skills} attributes={CATALOG.attributes} />);

    expect(screen.getByText('Strength')).toBeTruthy();
    expect(screen.getByText('Wisdom')).toBeTruthy();
    expect(screen.queryByText('Charisma')).toBeNull(); // no skills in this fixture
    expect(screen.getByText(/· Proficient/)).toBeTruthy();
    expect(screen.getByText('Lv 1 · 7')).toBeTruthy();
  });
});

describe('ChestCard', () => {
  const chest = CATALOG.chests[0]!;

  it('discloses the odds before opening', async () => {
    const onOpen = jest.fn();
    await render(
      <ChestCard
        chest={chest}
        odds={chestOddsViews(chest, CATALOG)}
        availability="available"
        opening={false}
        onOpen={onOpen}
      />,
    );

    await fireEvent.press(screen.getByRole('button', { name: 'View odds' }));
    expect(screen.getByText('70%')).toBeTruthy();
    expect(screen.getByText('30%')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Open for 100 gold' }));

    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('cannot be opened without enough gold', async () => {
    const onOpen = jest.fn();
    await render(
      <ChestCard
        chest={chest}
        odds={[]}
        availability="not_enough_gold"
        opening={false}
        onOpen={onOpen}
      />,
    );

    await fireEvent.press(screen.getByRole('button', { name: 'Open for 100 gold' }));

    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.getByText(/Not enough gold yet/)).toBeTruthy();
  });
});

describe('AttributeList in allocation mode', () => {
  it('previews added points and reports +/- presses', async () => {
    const onAdjust = jest.fn();
    await render(
      <AttributeList
        values={SHEET.attributes}
        definitions={CATALOG.attributes}
        preview={{ ...ZERO_ATTRIBUTES, strength: 2 }}
        canIncrease={() => true}
        onAdjust={onAdjust}
      />,
    );

    expect(screen.getByLabelText('Strength 10')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Add a point to Vitality' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Remove a point from Strength' }));
    // Nothing previewed for Dexterity, so there is nothing to remove.
    await fireEvent.press(screen.getByRole('button', { name: 'Remove a point from Dexterity' }));

    expect(onAdjust.mock.calls).toEqual([
      ['vitality', 1],
      ['strength', -1],
    ]);
  });
});

describe('LevelUpBanner', () => {
  it('announces the new level and offers allocation', async () => {
    const onAllocate = jest.fn();
    await render(<LevelUpBanner level={3} attributePoints={3} onAllocate={onAllocate} />);

    expect(screen.getByText('Level up! You reached level 3.')).toBeTruthy();
    expect(screen.getByText('+3 attribute points to spend.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Allocate points' }));

    expect(onAllocate).toHaveBeenCalledTimes(1);
  });

  it('omits the allocation prompt when a level is regained without new points', async () => {
    await render(<LevelUpBanner level={2} attributePoints={0} />);

    expect(screen.queryByRole('button', { name: 'Allocate points' })).toBeNull();
  });
});
