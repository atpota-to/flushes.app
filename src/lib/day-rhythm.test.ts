import { describe, expect, it } from 'vitest';
import { buildDayRhythm, hourLabel, spokenHour, RHYTHM_BUCKETS } from './day-rhythm';

/**
 * A local date at a given hour, built from the parts.
 *
 * The dial buckets in local time, so a fixture from an ISO string
 * (`new Date('2026-08-04T21:00:00Z')`) would be 9pm only for a runner on UTC
 * and some other hour everywhere else — which is the exact confusion this
 * module is about, and not something its tests should be subject to.
 */
const at = (hour: number, day = 4) => new Date(2026, 7, day, hour, 30);

describe('buildDayRhythm', () => {
  it('counts flushes into the hour they landed in', () => {
    const rhythm = buildDayRhythm([at(21), at(21), at(9), at(0)]);

    expect(rhythm.hours[21]).toBe(2);
    expect(rhythm.hours[9]).toBe(1);
    expect(rhythm.hours[0]).toBe(1);
    expect(rhythm.total).toBe(4);
    expect(rhythm.max).toBe(2);
    expect(rhythm.peakHour).toBe(21);
  });

  it('always returns twenty-four buckets, zero-filled', () => {
    const rhythm = buildDayRhythm([at(13)]);

    expect(rhythm.hours).toHaveLength(RHYTHM_BUCKETS);
    expect(rhythm.hours.filter((count) => count === 0)).toHaveLength(RHYTHM_BUCKETS - 1);
  });

  it('has no peak at all for an account with nothing to plot', () => {
    const rhythm = buildDayRhythm([]);

    // Not hour 0: a dial that named midnight as the busiest hour of an empty
    // day would be stating a fact about a person from no evidence.
    expect(rhythm.peakHour).toBeNull();
    expect(rhythm.max).toBe(0);
    expect(rhythm.total).toBe(0);
    expect(rhythm.hours).toHaveLength(RHYTHM_BUCKETS);
  });

  it('gives the earliest hour the tie, so the figure does not wander', () => {
    const rhythm = buildDayRhythm([at(3), at(17)]);

    expect(rhythm.max).toBe(1);
    expect(rhythm.peakHour).toBe(3);
    // Same data, same answer — the property the tie-break exists for.
    expect(buildDayRhythm([at(17), at(3)]).peakHour).toBe(3);
  });

  it('skips an unparseable date rather than banking it at midnight', () => {
    const rhythm = buildDayRhythm([new Date('nonsense'), at(14)]);

    expect(rhythm.hours[0]).toBe(0);
    expect(rhythm.total).toBe(1);
    expect(rhythm.peakHour).toBe(14);
  });

  it('hands out a fresh bucket array each time', () => {
    const first = buildDayRhythm([]);
    first.hours[5] = 99;

    expect(buildDayRhythm([]).hours[5]).toBe(0);
  });
});

describe('hourLabel', () => {
  it('reads midnight and noon as twelve, not zero', () => {
    expect(hourLabel(0)).toBe('12am');
    expect(hourLabel(12)).toBe('12pm');
  });

  it('names the rest of the clock', () => {
    expect(hourLabel(1)).toBe('1am');
    expect(hourLabel(11)).toBe('11am');
    expect(hourLabel(13)).toBe('1pm');
    expect(hourLabel(23)).toBe('11pm');
  });

  it('wraps an hour off the end of the clock instead of printing it', () => {
    expect(hourLabel(24)).toBe('12am');
    expect(hourLabel(-1)).toBe('11pm');
  });

  it('spaces the period for a screen reader', () => {
    expect(spokenHour(21)).toBe('9 pm');
    expect(spokenHour(0)).toBe('12 am');
  });
});
