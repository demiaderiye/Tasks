import { describe, expect, it, jest } from '@jest/globals';
// React Native Testing Library v14: render and events are async (React 19 concurrent rendering).
import { fireEvent, render, screen } from '@testing-library/react-native';

import type { Catalog, CharacterSheet } from '@/api/types';

import { AttributeList } from './AttributeList';
import { CharacterCreationForm } from './CharacterCreationForm';
import { CharacterDashboard } from './CharacterDashboard';
import { LevelUpBanner } from './LevelUpBanner';

const CATALOG: Catalog = {
  classes: [
    {
      key: 'warrior',
      name: 'Warrior',
      description: 'Masters physical attacks and defense.',
      focus: ['strength', 'vitality'],
      starting_attributes: { strength: 7, intelligence: 3, dexterity: 4, vitality: 6 },
    },
    {
      key: 'mage',
      name: 'Mage',
      description: 'Wields magical damage and abilities.',
      focus: ['intelligence'],
      starting_attributes: { strength: 3, intelligence: 8, dexterity: 4, vitality: 5 },
    },
  ],
  attributes: [
    { key: 'strength', name: 'Strength', description: 'Physical power.' },
    { key: 'intelligence', name: 'Intelligence', description: 'Magical and mental power.' },
    { key: 'dexterity', name: 'Dexterity', description: 'Speed and precision.' },
    { key: 'vitality', name: 'Vitality', description: 'Physical resilience.' },
  ],
  skills: [{ key: 'discipline', name: 'Discipline', description: 'Routines.' }],
  default_skill: 'discipline',
};

const SHEET: CharacterSheet = {
  id: 'c1',
  name: 'Aria',
  character_class: 'warrior',
  ruleset_version: 1,
  progress: {
    level: 2,
    total_xp: 150,
    xp_into_level: 50,
    xp_required_for_next_level: 282,
    is_max_level: false,
  },
  gold: 70,
  unspent_attribute_points: 3,
  attributes: { strength: 7, intelligence: 3, dexterity: 4, vitality: 6 },
  max_attribute_value: 100,
  skills: [
    {
      skill: 'discipline',
      name: 'Discipline',
      progress: {
        level: 1,
        total_xp: 25,
        xp_into_level: 25,
        xp_required_for_next_level: 50,
        is_max_level: false,
      },
    },
  ],
  created_at: '2026-11-12T15:00:00Z',
  updated_at: '2026-11-12T15:00:00Z',
};

describe('CharacterCreationForm', () => {
  it('shows the chosen class starting attributes and submits a trimmed name', async () => {
    const onSubmit = jest.fn();
    await render(
      <CharacterCreationForm catalog={CATALOG} submitting={false} onSubmit={onSubmit} />,
    );

    await fireEvent.changeText(screen.getByLabelText('Name'), '  Lyra ');
    await fireEvent.press(screen.getByRole('radio', { name: 'Mage' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Create hero' }));

    expect(screen.getByLabelText('Intelligence 8')).toBeTruthy();
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Lyra', character_class: 'mage' });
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
    className: 'Warrior',
    attributeDefinitions: CATALOG.attributes,
    fetchedAt: '2026-11-12T15:00:00Z',
    onOpenRewards: jest.fn(),
  };

  it('shows level, XP progress, gold and lets the user allocate points', async () => {
    const onAllocate = jest.fn();
    await render(<CharacterDashboard {...props} fromCache={false} onAllocate={onAllocate} />);

    expect(screen.getByText('Warrior · Level 2')).toBeTruthy();
    expect(screen.getAllByText('50 / 282 XP to level 3').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Gold: 70')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Allocate points' }));

    expect(onAllocate).toHaveBeenCalledTimes(1);
  });

  it('marks cached data as offline and disables allocation', async () => {
    const onAllocate = jest.fn();
    await render(<CharacterDashboard {...props} fromCache onAllocate={onAllocate} />);

    expect(screen.getByText(/^Offline · showing data from/)).toBeTruthy();
    expect(screen.getByText('Connect to allocate points.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Allocate points' }));

    expect(onAllocate).not.toHaveBeenCalled();
  });

  it('hides the allocation callout without unspent points', async () => {
    await render(
      <CharacterDashboard
        {...props}
        sheet={{ ...SHEET, unspent_attribute_points: 0 }}
        fromCache={false}
        onAllocate={jest.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Allocate points' })).toBeNull();
  });
});

describe('AttributeList in allocation mode', () => {
  it('previews added points and reports +/- presses', async () => {
    const onAdjust = jest.fn();
    await render(
      <AttributeList
        values={SHEET.attributes}
        definitions={CATALOG.attributes}
        preview={{ strength: 2, intelligence: 0, dexterity: 0, vitality: 0 }}
        canIncrease={() => true}
        onAdjust={onAdjust}
      />,
    );

    expect(screen.getByLabelText('Strength 9')).toBeTruthy();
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
