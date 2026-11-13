import { describe, expect, it } from '@jest/globals';

import {
  canReopen,
  completionBlocker,
  resolveState,
  type OccurrenceFacts,
} from './occurrenceState';

const TODAY = '2026-11-12';
const YESTERDAY = '2026-11-11';
const TOMORROW = '2026-11-13';

function facts(overrides: Partial<OccurrenceFacts> = {}): OccurrenceFacts {
  return {
    isCancelled: false,
    isCompleted: false,
    isRecurring: true,
    scheduledFor: TODAY,
    nextScheduledFor: null,
    ...overrides,
  };
}

describe('resolveState', () => {
  it.each([
    [{ isCancelled: true, isCompleted: true }, 'cancelled'],
    [{ isCompleted: true }, 'completed'],
    [{ isRecurring: false, scheduledFor: null }, 'unscheduled'],
    [{ scheduledFor: TOMORROW }, 'upcoming'],
    [{}, 'due_today'],
    [{ scheduledFor: YESTERDAY, nextScheduledFor: TOMORROW }, 'overdue'],
    [{ scheduledFor: YESTERDAY, nextScheduledFor: TODAY }, 'missed'],
    [{ isRecurring: false, scheduledFor: YESTERDAY, nextScheduledFor: TODAY }, 'overdue'],
  ] as const)('%j -> %s', (overrides, expected) => {
    expect(resolveState(facts(overrides), TODAY)).toBe(expected);
  });
});

describe('completionBlocker', () => {
  it('allows current recurring occurrences', () => {
    expect(completionBlocker(facts(), TODAY)).toBeNull();
    expect(completionBlocker(facts({ scheduledFor: YESTERDAY }), TODAY)).toBeNull();
  });

  it('blocks future and missed recurring occurrences', () => {
    expect(completionBlocker(facts({ scheduledFor: TOMORROW }), TODAY)).toBe('upcoming');
    expect(
      completionBlocker(facts({ scheduledFor: YESTERDAY, nextScheduledFor: TODAY }), TODAY),
    ).toBe('missed');
  });

  it('allows one-time tasks early and undated', () => {
    expect(completionBlocker(facts({ isRecurring: false, scheduledFor: TOMORROW }), TODAY)).toBe(
      null,
    );
    expect(completionBlocker(facts({ isRecurring: false, scheduledFor: null }), TODAY)).toBe(null);
  });
});

describe('canReopen', () => {
  it('only reopens completed occurrences that could be completed again', () => {
    expect(canReopen(facts({ isCompleted: true }), TODAY)).toBe(true);
    expect(canReopen(facts(), TODAY)).toBe(false);
    expect(
      canReopen(
        facts({ isCompleted: true, scheduledFor: YESTERDAY, nextScheduledFor: TODAY }),
        TODAY,
      ),
    ).toBe(false);
  });
});
