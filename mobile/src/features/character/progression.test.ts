import { describe, expect, it } from '@jest/globals';

import type { LevelProgress, RewardSummary } from '@/api/types';

import {
  EMPTY_ALLOCATION,
  adjustAllocation,
  allocatedPoints,
  confirmedRewardsHeading,
  describeLevelProgress,
  describeReward,
  levelProgressRatio,
  summarizeConfirmedRewards,
  toAllocationRequest,
  validateCharacterName,
  type AllocationLimits,
} from './progression';

function progress(overrides: Partial<LevelProgress>): LevelProgress {
  return {
    level: 2,
    total_xp: 150,
    xp_into_level: 50,
    xp_required_for_next_level: 200,
    is_max_level: false,
    ...overrides,
  };
}

describe('level progress display', () => {
  it('uses the server XP within the level', () => {
    expect(levelProgressRatio(progress({}))).toBe(0.25);
    expect(describeLevelProgress(progress({}))).toBe('50 / 200 XP to level 3');
  });

  it('shows a full bar at the maximum level', () => {
    const top = progress({ xp_required_for_next_level: null, is_max_level: true });

    expect(levelProgressRatio(top)).toBe(1);
    expect(describeLevelProgress(top)).toBe('Maximum level reached');
  });

  it('clamps unexpected values instead of overflowing the bar', () => {
    expect(levelProgressRatio(progress({ xp_into_level: 500 }))).toBe(1);
    expect(levelProgressRatio(progress({ xp_required_for_next_level: 0 }))).toBe(0);
  });
});

describe('describeReward', () => {
  const names = new Map([['knowledge', 'Knowledge']]);

  it('lists XP, gold and named skill XP', () => {
    const parts = describeReward(
      { character_xp: 50, gold: 20, skill_xp: [{ skill: 'knowledge', skill_xp: 25 }] },
      names,
    );

    expect(parts).toEqual(['+50 XP', '+20 gold', '+25 Knowledge XP']);
  });

  it('shows reversals as negative amounts and falls back to the skill key', () => {
    const parts = describeReward(
      { character_xp: -50, gold: -20, skill_xp: [{ skill: 'creativity', skill_xp: -25 }] },
      names,
    );

    expect(parts).toEqual(['-50 XP', '-20 gold', '-25 creativity XP']);
  });
});

describe('attribute allocation preview', () => {
  const limits: AllocationLimits = {
    availablePoints: 2,
    current: { strength: 99, intelligence: 3, dexterity: 4, vitality: 6 },
    maxAttributeValue: 100,
  };

  it('adds points up to the available total', () => {
    let draft = adjustAllocation(EMPTY_ALLOCATION, 'vitality', 1, limits);
    draft = adjustAllocation(draft, 'dexterity', 1, limits);
    const unchanged = adjustAllocation(draft, 'dexterity', 1, limits);

    expect(allocatedPoints(draft)).toBe(2);
    expect(unchanged).toBe(draft);
  });

  it('respects the attribute cap', () => {
    const once = adjustAllocation(EMPTY_ALLOCATION, 'strength', 1, limits);

    expect(adjustAllocation(once, 'strength', 1, limits)).toBe(once);
  });

  it('never goes below zero', () => {
    expect(adjustAllocation(EMPTY_ALLOCATION, 'strength', -1, limits)).toBe(EMPTY_ALLOCATION);
  });

  it('sends only attributes that receive points', () => {
    const draft = { ...EMPTY_ALLOCATION, intelligence: 2 };

    expect(toAllocationRequest(draft)).toEqual({ intelligence: 2 });
  });
});

describe('summarizeConfirmedRewards', () => {
  const grant: RewardSummary = {
    id: 'g1',
    kind: 'grant',
    character_xp: 50,
    gold: 20,
    skill_xp: [{ skill: 'discipline', skill_xp: 25 }],
    level_before: 1,
    level_after: 1,
    leveled_up: false,
    attribute_points_awarded: 0,
    created_at: '2026-11-12T15:00:00Z',
  };

  it('adds up a batch of synced completions per skill', () => {
    const second = { ...grant, id: 'g2', skill_xp: [{ skill: 'knowledge', skill_xp: 10 }] };

    const summary = summarizeConfirmedRewards([grant, second]);

    expect(summary.character_xp).toBe(100);
    expect(summary.gold).toBe(40);
    expect(summary.skill_xp).toEqual([
      { skill: 'discipline', skill_xp: 25 },
      { skill: 'knowledge', skill_xp: 10 },
    ]);
    expect(summary.levelUp).toBeNull();
  });

  it('reports the final level and all attribute points earned', () => {
    const levelUp = {
      ...grant,
      id: 'g2',
      level_before: 1,
      level_after: 2,
      leveled_up: true,
      attribute_points_awarded: 3,
    };

    expect(summarizeConfirmedRewards([grant, levelUp]).levelUp).toEqual({
      level: 2,
      attributePoints: 3,
    });
  });

  it('nets a grant against its reversal', () => {
    const reversal = {
      ...grant,
      id: 'r1',
      kind: 'reversal' as const,
      character_xp: -50,
      gold: -20,
    };
    const reversed = { ...reversal, skill_xp: [{ skill: 'discipline', skill_xp: -25 }] };

    const summary = summarizeConfirmedRewards([grant, reversed]);

    expect([summary.character_xp, summary.gold]).toEqual([0, 0]);
    expect(summary.skill_xp).toEqual([{ skill: 'discipline', skill_xp: 0 }]);
  });
});

describe('confirmedRewardsHeading', () => {
  const grant = { kind: 'grant' } as RewardSummary;
  const reversal = { kind: 'reversal' } as RewardSummary;

  it.each([
    [[grant], 'Reward confirmed'],
    [[grant, grant], '2 rewards confirmed'],
    [[reversal], 'Reward reversed (task reopened)'],
    [[grant, reversal], 'Rewards updated'],
  ])('%#: %p', (rewards, heading) => {
    expect(confirmedRewardsHeading(rewards)).toBe(heading);
  });
});

describe('validateCharacterName', () => {
  it('accepts a normal name after trimming', () => {
    expect(validateCharacterName('  Lyra ')).toBeUndefined();
  });

  it.each([
    ['L', 'at least 2'],
    ['x'.repeat(31), 'at most 30'],
    ['1234', 'one letter'],
  ])('rejects %p', (name, message) => {
    expect(validateCharacterName(name)).toContain(message);
  });
});
