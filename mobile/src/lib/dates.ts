import type { IsoDate } from '@/api/types';

/**
 * One formatter per options and zone. Constructing an Intl.DateTimeFormat costs far more
 * than formatting with one (notably on Hermes), and reminder planning converts thousands
 * of zoned times per run.
 */
function cachedFormatter(
  cache: Map<string, Intl.DateTimeFormat>,
  options: Intl.DateTimeFormatOptions,
  timeZone: string,
): Intl.DateTimeFormat {
  let formatter = cache.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone });
    cache.set(timeZone, formatter);
  }
  return formatter;
}

const DATE_PARTS: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
};
const DATE_TIME_PARTS: Intl.DateTimeFormatOptions = {
  ...DATE_PARTS,
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
};
const dateFormatters = new Map<string, Intl.DateTimeFormat>();
const dateTimeFormatters = new Map<string, Intl.DateTimeFormat>();

/** Calendar date (YYYY-MM-DD) of `now` in an IANA time zone. */
export function todayInTimeZone(timeZone: string, now: Date = new Date()): IsoDate {
  const parts = cachedFormatter(dateFormatters, DATE_PARTS, timeZone).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Device-local calendar date of a Date (used for date pickers). */
export function toIsoDate(date: Date): IsoDate {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Parse YYYY-MM-DD as local midnight; `new Date(iso)` would parse it as UTC. */
export function fromIsoDate(isoDate: IsoDate): Date {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
}

export function formatDisplayDate(isoDate: IsoDate): string {
  return fromIsoDate(isoDate).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/** "HH:MM:SS" (API) or "HH:MM" → "HH:MM". */
export function formatTime(time: string): string {
  return time.slice(0, 5);
}

export function toTimeString(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function timeStringToDate(time: string): Date {
  const [hours, minutes] = time.split(':').map(Number);
  const date = new Date();
  date.setHours(hours ?? 0, minutes ?? 0, 0, 0);
  return date;
}

/** Offset of `timeZone` from UTC at `instant`, in milliseconds (e.g. -6h for CST). */
function timeZoneOffsetMs(instant: number, timeZone: string): number {
  const parts = cachedFormatter(dateTimeFormatters, DATE_TIME_PARTS, timeZone).formatToParts(
    new Date(instant),
  );
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((candidate) => candidate.type === type)?.value ?? 0);
  const wallClockAsUtc = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
  return wallClockAsUtc - Math.floor(instant / 1000) * 1000;
}

/**
 * The instant at which the wall clock in `timeZone` shows `date` + `time` (HH:MM[:SS]).
 * DST follows the backend (Python zoneinfo, fold=0): an ambiguous fall-back time resolves
 * to its first occurrence and a time inside the spring-forward gap to the instant after
 * the transition (e.g. 02:30 becomes 03:30).
 */
export function zonedDateTimeToInstant(date: IsoDate, time: string, timeZone: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute, second] = time.split(':').map(Number);
  const wallClockAsUtc = Date.UTC(
    year ?? 1970,
    (month ?? 1) - 1,
    day ?? 1,
    hour ?? 0,
    minute ?? 0,
    second ?? 0,
  );
  // The offset can differ on either side of a transition, so try both and keep the
  // candidates whose wall clock really matches.
  const offsets = new Set([
    timeZoneOffsetMs(wallClockAsUtc, timeZone),
    timeZoneOffsetMs(wallClockAsUtc - timeZoneOffsetMs(wallClockAsUtc, timeZone), timeZone),
  ]);
  const candidates = [...offsets].map((offset) => wallClockAsUtc - offset);
  const exact = candidates.filter(
    (instant) => instant + timeZoneOffsetMs(instant, timeZone) === wallClockAsUtc,
  );
  return new Date(exact.length > 0 ? Math.min(...exact) : Math.max(...candidates));
}

/** `date` (YYYY-MM-DD) moved by a whole number of calendar days (negative = earlier). */
export function addDaysToIsoDate(date: IsoDate, days: number): IsoDate {
  const shifted = fromIsoDate(date);
  shifted.setDate(shifted.getDate() + days);
  return toIsoDate(shifted);
}
