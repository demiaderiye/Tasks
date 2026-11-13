import { describe, expect, it } from '@jest/globals';

import { addDaysToIsoDate, zonedDateTimeToInstant } from './dates';

describe('zonedDateTimeToInstant', () => {
  it('converts a wall-clock time in an IANA zone to UTC', () => {
    expect(zonedDateTimeToInstant('2026-11-12', '09:30', 'America/Chicago').toISOString()).toBe(
      '2026-11-12T15:30:00.000Z',
    );
    expect(zonedDateTimeToInstant('2026-07-01', '09:30:00', 'Europe/Berlin').toISOString()).toBe(
      '2026-07-01T07:30:00.000Z',
    );
  });

  it('moves a time inside the spring-forward gap to after the transition', () => {
    // 2026-03-08 02:30 does not exist in Chicago; it becomes 03:30 CDT (08:30Z).
    expect(zonedDateTimeToInstant('2026-03-08', '02:30', 'America/Chicago').toISOString()).toBe(
      '2026-03-08T08:30:00.000Z',
    );
  });

  it('uses the first occurrence of an ambiguous fall-back time', () => {
    // 2026-11-01 01:30 happens twice in Chicago; the first is 01:30 CDT (06:30Z).
    expect(zonedDateTimeToInstant('2026-11-01', '01:30', 'America/Chicago').toISOString()).toBe(
      '2026-11-01T06:30:00.000Z',
    );
  });

  it('handles zones ahead of UTC across the date line', () => {
    expect(zonedDateTimeToInstant('2026-11-12', '07:00', 'Pacific/Auckland').toISOString()).toBe(
      '2026-11-11T18:00:00.000Z',
    );
  });
});

describe('addDaysToIsoDate', () => {
  it('rolls over months and years in both directions', () => {
    expect(addDaysToIsoDate('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDaysToIsoDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysToIsoDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDaysToIsoDate('2026-11-12', 7)).toBe('2026-11-19');
  });
});
