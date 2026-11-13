/**
 * Display helpers for server-computed progression. Nothing here decides XP, levels or
 * rewards: the client is untrusted, so it only formats what the server returned and
 * previews an attribute allocation that the server re-validates.
 */
import {
  ATTRIBUTES,
  type Attribute,
  type AttributeValues,
  type LevelProgress,
  type ReturnBonus,
  type RewardHistoryEntry,
  type RewardSkillXp,
  type RewardSummary,
  type StreakStatus,
} from '@/api/types';
import { CHARACTER_NAME_MAX_LENGTH, CHARACTER_NAME_MIN_LENGTH } from '@/constants/progression';

/** Share of the current level completed, 0..1 (full at the maximum level). */
export function levelProgressRatio(progress: LevelProgress): number {
  const required = progress.xp_required_for_next_level;
  if (required === null) return 1;
  if (required <= 0) return 0;
  return Math.min(1, Math.max(0, progress.xp_into_level / required));
}

export function describeLevelProgress(progress: LevelProgress): string {
  if (progress.xp_required_for_next_level === null) return 'Maximum level reached';
  return `${progress.xp_into_level} / ${progress.xp_required_for_next_level} XP to level ${
    progress.level + 1
  }`;
}

function signed(amount: number): string {
  return amount >= 0 ? `+${amount}` : `${amount}`;
}

/**
 * e.g. ["+50 XP", "+20 gold", "+25 Investigation XP"]; reversals show negative amounts.
 * Zero amounts are left out (a chest purchase only spends gold).
 */
export function describeReward(
  reward: Pick<RewardSummary, 'character_xp' | 'gold' | 'skill_xp'>,
  skillNames: ReadonlyMap<string, string>,
): string[] {
  return [
    ...(reward.character_xp !== 0 ? [`${signed(reward.character_xp)} XP`] : []),
    ...(reward.gold !== 0 ? [`${signed(reward.gold)} gold`] : []),
    ...reward.skill_xp.map(
      (line) => `${signed(line.skill_xp)} ${skillNames.get(line.skill) ?? line.skill} XP`,
    ),
  ];
}

export interface RewardFeedbackSummary {
  character_xp: number;
  gold: number;
  skill_xp: RewardSkillXp[];
  /** Set when any confirmed reward raised the level. */
  levelUp: { level: number; attributePoints: number } | null;
}

/** Totals of several confirmed rewards (e.g. a batch of offline completions). */
export function summarizeConfirmedRewards(
  rewards: readonly RewardSummary[],
): RewardFeedbackSummary {
  const skillTotals = new Map<string, number>();
  for (const line of rewards.flatMap((reward) => reward.skill_xp)) {
    skillTotals.set(line.skill, (skillTotals.get(line.skill) ?? 0) + line.skill_xp);
  }
  const last = rewards.at(-1);
  const leveledUp = rewards.some((reward) => reward.leveled_up);
  return {
    character_xp: rewards.reduce((total, reward) => total + reward.character_xp, 0),
    gold: rewards.reduce((total, reward) => total + reward.gold, 0),
    skill_xp: [...skillTotals].map(([skill, skill_xp]) => ({ skill, skill_xp })),
    levelUp:
      leveledUp && last
        ? {
            level: last.level_after,
            attributePoints: rewards.reduce((t, reward) => t + reward.attribute_points_awarded, 0),
          }
        : null,
  };
}

/** Heading for confirmed rewards; reopened tasks must not read as a new reward. */
export function confirmedRewardsHeading(rewards: readonly RewardSummary[]): string {
  const reversals = rewards.filter((reward) => reward.kind === 'reversal').length;
  if (reversals === 0) {
    return rewards.length === 1 ? 'Reward confirmed' : `${rewards.length} rewards confirmed`;
  }
  if (reversals === rewards.length) {
    return reversals === 1 ? 'Reward reversed (task reopened)' : `${reversals} rewards reversed`;
  }
  return 'Rewards updated';
}

/** Client-side form check only; the server applies the same rule authoritatively. */
export function validateCharacterName(name: string): string | undefined {
  const trimmed = name.trim();
  if (trimmed.length < CHARACTER_NAME_MIN_LENGTH) {
    return `Use at least ${CHARACTER_NAME_MIN_LENGTH} characters.`;
  }
  if (trimmed.length > CHARACTER_NAME_MAX_LENGTH) {
    return `Use at most ${CHARACTER_NAME_MAX_LENGTH} characters.`;
  }
  if (!/\p{L}/u.test(trimmed)) return 'Use at least one letter.';
  return undefined;
}

// --- Attribute allocation preview -----------------------------------------------------

export type AllocationDraft = AttributeValues;

export const EMPTY_ALLOCATION: AllocationDraft = {
  strength: 0,
  dexterity: 0,
  vitality: 0,
  intelligence: 0,
  wisdom: 0,
  charisma: 0,
};

export interface AllocationLimits {
  availablePoints: number;
  current: AttributeValues;
  maxAttributeValue: number;
}

export function allocatedPoints(draft: AllocationDraft): number {
  return ATTRIBUTES.reduce((total, attribute) => total + draft[attribute], 0);
}

export function canIncrease(
  draft: AllocationDraft,
  attribute: Attribute,
  limits: AllocationLimits,
): boolean {
  return (
    allocatedPoints(draft) < limits.availablePoints &&
    limits.current[attribute] + draft[attribute] < limits.maxAttributeValue
  );
}

/** Add or remove one previewed point, staying within the server's known limits. */
export function adjustAllocation(
  draft: AllocationDraft,
  attribute: Attribute,
  delta: 1 | -1,
  limits: AllocationLimits,
): AllocationDraft {
  const allowed = delta === 1 ? canIncrease(draft, attribute, limits) : draft[attribute] > 0;
  return allowed ? { ...draft, [attribute]: draft[attribute] + delta } : draft;
}

/** Request body for POST /characters/me/allocate-attributes/ (positive entries only). */
export function toAllocationRequest(draft: AllocationDraft): Partial<AttributeValues> {
  return Object.fromEntries(ATTRIBUTES.filter((a) => draft[a] > 0).map((a) => [a, draft[a]]));
}

// --- Streaks, return bonus and reward sources (all decided by the server) ---------------

/** "+40 gold in 2 more" toward the next milestone; null when every milestone is reached. */
export function describeNextMilestone(status: StreakStatus): string | null {
  const next = status.next_milestone;
  if (!next) return null;
  return `+${next.gold} gold in ${next.length - status.current} more`;
}

export function describeDailyStreak(status: StreakStatus): string {
  return status.current === 1 ? '1 perfect day' : `${status.current} perfect days`;
}

/** Task streaks count scheduled instances in a row, not calendar days. */
export function describeTaskStreak(status: StreakStatus): string {
  return `${status.current} in a row`;
}

export function describeReturnBonus(bonus: ReturnBonus): string {
  return (
    `Welcome back! ×${bonus.multiplier} gold on your next ${bonus.completions_remaining} ` +
    `task(s), until ${new Date(bonus.expires_at).toLocaleString()} ` +
    `(up to ${bonus.max_bonus_gold - bonus.bonus_gold_awarded} extra gold).`
  );
}

/**
 * What a ledger entry was for, e.g. "Daily streak milestone" or "Opened Iron chest".
 * Whether it was reversed is shown separately, next to the date.
 */
export function rewardSourceLabel(
  entry: Pick<
    RewardHistoryEntry,
    'source_type' | 'source_key' | 'kind' | 'task_title' | 'chest_key'
  >,
  chestNames: ReadonlyMap<string, string>,
): string {
  switch (entry.source_type) {
    case 'task_completion':
      return entry.task_title ?? 'Task';
    case 'streak_milestone':
      // Keys look like "daily:<start>:<length>" or "task:<id>:<start>:<length>".
      return entry.source_key.startsWith('daily:')
        ? 'Daily streak milestone'
        : `Task streak milestone · ${entry.task_title ?? 'Task'}`;
    case 'chest_opening': {
      const key = entry.chest_key ?? '';
      return `Opened ${chestNames.get(key) ?? (key || 'chest')}`;
    }
    default: {
      const unexpected: never = entry.source_type;
      return String(unexpected);
    }
  }
}
