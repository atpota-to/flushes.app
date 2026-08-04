import { describe, expect, it } from 'vitest';
import {
  buildActivityChart,
  DAY_VIEW_MAX_SPAN_DAYS,
  MAX_MONTH_BUCKETS,
  MIN_WEEK_BUCKETS,
  MIN_WINDOW_DAYS,
  WEEK_VIEW_MAX_SPAN_DAYS,
} from './activity-chart';

/**
 * Local noon, always.
 *
 * The chart buckets in local time, so a fixture built at midnight would sit on
 * the boundary it is meant to be testing — and one built from an ISO string
 * (`new Date('2026-08-04')`) would be midnight *UTC*, i.e. the 3rd for every
 * runner west of Greenwich. Noon is the middle of the day in every timezone.
 */
const at = (year: number, month: number, day: number) =>
  new Date(year, month - 1, day, 12);

/** 2026-08-04 was a Tuesday; the Sunday of its week is 2026-08-02. */
const TODAY = at(2026, 8, 4);

const keys = (dates: Date[], today = TODAY) =>
  buildActivityChart(dates, today).buckets.map((bucket) => bucket.key);

describe('buildActivityChart', () => {
  it('draws a month of days for an account that started this morning', () => {
    // The bug this whole module exists for: one flush, one month in the window,
    // one bar filling the card.
    const chart = buildActivityChart([TODAY], TODAY);

    expect(chart.granularity).toBe('day');
    expect(chart.buckets).toHaveLength(MIN_WINDOW_DAYS);
    expect(chart.buckets[0].key).toBe('2026-07-06');
    expect(chart.buckets[MIN_WINDOW_DAYS - 1].key).toBe('2026-08-04');
    expect(chart.total).toBe(1);
    expect(chart.max).toBe(1);
  });

  it('still draws a month of days when there are no flushes at all', () => {
    const chart = buildActivityChart([], TODAY);

    expect(chart.granularity).toBe('day');
    expect(chart.buckets).toHaveLength(MIN_WINDOW_DAYS);
    expect(chart.total).toBe(0);
    expect(chart.max).toBe(0);
  });

  it('counts several flushes on one day into one bucket', () => {
    const chart = buildActivityChart(
      [at(2026, 8, 4), at(2026, 8, 4), at(2026, 8, 3), at(2026, 7, 30)],
      TODAY,
    );

    const counted = chart.buckets.filter((bucket) => bucket.count > 0);
    expect(counted).toEqual([
      { key: '2026-07-30', endKey: '2026-07-30', count: 1 },
      { key: '2026-08-03', endKey: '2026-08-03', count: 1 },
      { key: '2026-08-04', endKey: '2026-08-04', count: 2 },
    ]);
    expect(chart.total).toBe(4);
    expect(chart.max).toBe(2);
  });

  it('grows the daily window past the minimum, up to the handover', () => {
    // 35 days back inclusive is 2026-07-01, the last span the day view keeps.
    const chart = buildActivityChart([at(2026, 7, 1)], TODAY);

    expect(chart.granularity).toBe('day');
    expect(chart.buckets).toHaveLength(DAY_VIEW_MAX_SPAN_DAYS);
    expect(chart.buckets[0].key).toBe('2026-07-01');
  });

  it('switches to weeks one day past the handover, never to five bars', () => {
    const chart = buildActivityChart([at(2026, 6, 30)], TODAY);

    expect(chart.granularity).toBe('week');
    // Six weeks of history, but ten bars: a five-bar chart is the one-bar
    // problem in a quieter voice.
    expect(chart.buckets).toHaveLength(MIN_WEEK_BUCKETS);
    expect(chart.buckets[MIN_WEEK_BUCKETS - 1].key).toBe('2026-08-02');
  });

  it('opens weekly buckets on Sunday and ends them on Saturday', () => {
    const chart = buildActivityChart(
      [at(2026, 6, 1), at(2026, 6, 6), at(2026, 6, 7)],
      TODAY,
    );

    expect(chart.granularity).toBe('week');
    const counted = chart.buckets.filter((bucket) => bucket.count > 0);
    // 1 and 6 June are the Monday and the Saturday of one week; 7 June is the
    // Sunday that opens the next.
    expect(counted).toEqual([
      { key: '2026-05-31', endKey: '2026-06-06', count: 2 },
      { key: '2026-06-07', endKey: '2026-06-13', count: 1 },
    ]);
  });

  it('clamps the last bucket to today rather than naming a future date', () => {
    const chart = buildActivityChart([at(2026, 6, 30)], TODAY);
    const last = chart.buckets[chart.buckets.length - 1];

    // The week of 2 August runs to Saturday the 8th; today is the Tuesday.
    expect(last.key).toBe('2026-08-02');
    expect(last.endKey).toBe('2026-08-04');
  });

  it('grows the weekly window with the history, up to the handover', () => {
    // 182 days back inclusive is 2026-02-04, the last span the week view keeps.
    const chart = buildActivityChart([at(2026, 2, 4)], TODAY);

    expect(chart.granularity).toBe('week');
    expect(chart.buckets).toHaveLength(27);
    expect(chart.buckets[0].key).toBe('2026-02-01');
  });

  it('switches to months one day past the weekly handover', () => {
    const chart = buildActivityChart([at(2026, 2, 3)], TODAY);

    expect(chart.granularity).toBe('month');
    expect(chart.buckets.map((bucket) => bucket.key)).toEqual([
      '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08',
    ]);
  });

  it('runs monthly buckets from the first flush to the current month', () => {
    const chart = buildActivityChart(
      [at(2025, 3, 15), at(2025, 3, 20), at(2026, 8, 1)],
      TODAY,
    );

    expect(chart.granularity).toBe('month');
    expect(chart.buckets[0]).toEqual({ key: '2025-03', endKey: '2025-03-31', count: 2 });
    expect(chart.buckets[chart.buckets.length - 1]).toEqual({
      key: '2026-08',
      endKey: '2026-08-04',
      count: 1,
    });
    expect(chart.buckets).toHaveLength(18);
  });

  it('caps the monthly window and drops what falls off the left edge', () => {
    const chart = buildActivityChart([at(2010, 1, 1), at(2026, 8, 4)], TODAY);

    expect(chart.buckets).toHaveLength(MAX_MONTH_BUCKETS);
    expect(chart.buckets[0].key).toBe('2024-09');
    // The 2010 record is outside the window, so it is not in the total either.
    expect(chart.total).toBe(1);
  });

  it('drops dates in the future instead of piling them onto today', () => {
    const chart = buildActivityChart([at(2026, 8, 4), at(2026, 12, 25)], TODAY);

    expect(chart.granularity).toBe('day');
    expect(chart.total).toBe(1);
    expect(chart.buckets[chart.buckets.length - 1].count).toBe(1);
  });

  it('ignores unparseable timestamps', () => {
    const chart = buildActivityChart([new Date(NaN), at(2026, 8, 4)], TODAY);

    expect(chart.total).toBe(1);
    expect(chart.max).toBe(1);
  });

  it('returns nothing to draw when today itself is invalid', () => {
    const chart = buildActivityChart([at(2026, 8, 4)], new Date(NaN));

    expect(chart.buckets).toEqual([]);
    expect(chart.max).toBe(0);
  });

  it('always has something to draw, at every span', () => {
    // Walks the handovers rather than trusting the three branches to agree:
    // the window is contiguous, oldest first, and never fewer than seven bars
    // whatever the account's history looks like.
    for (const back of [0, 1, 29, 34, 35, 36, 70, 181, 182, 183, 400, 5000]) {
      const first = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() - back, 12);
      const chart = buildActivityChart([first, TODAY], TODAY);
      const label = `${back} days of history`;

      expect(chart.buckets.length, label).toBeGreaterThanOrEqual(7);
      expect(chart.max, label).toBeGreaterThanOrEqual(1);
      expect(new Set(chart.buckets.map((bucket) => bucket.key)).size, label).toBe(
        chart.buckets.length,
      );
      expect([...chart.buckets.map((bucket) => bucket.key)], label).toEqual(
        [...chart.buckets.map((bucket) => bucket.key)].sort(),
      );
    }
  });

  it('holds the window steady across a spring-forward boundary', () => {
    // US DST began on 2026-03-08. A window built with millisecond arithmetic
    // loses an hour here and slides a day off the end of the chart.
    const march = at(2026, 3, 21);
    const chart = buildActivityChart([march], march);

    expect(chart.buckets).toHaveLength(MIN_WINDOW_DAYS);
    expect(chart.buckets[0].key).toBe('2026-02-20');
    expect(chart.buckets[MIN_WINDOW_DAYS - 1].key).toBe('2026-03-21');
  });

  it('keeps the handovers ordered', () => {
    expect(MIN_WINDOW_DAYS).toBeLessThanOrEqual(DAY_VIEW_MAX_SPAN_DAYS);
    expect(DAY_VIEW_MAX_SPAN_DAYS).toBeLessThan(WEEK_VIEW_MAX_SPAN_DAYS);
  });
});

describe('bucket keys', () => {
  it('are local dates, not UTC ones', () => {
    // 23:30 local on the 4th is the 5th in UTC anywhere east of the meridian
    // and the 4th anywhere west of it. The reader's own calendar wins.
    const lateEvening = new Date(2026, 7, 4, 23, 30);
    expect(keys([lateEvening]).at(-1)).toBe('2026-08-04');
  });
});
