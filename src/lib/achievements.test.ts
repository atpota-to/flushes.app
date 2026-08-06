import { describe, expect, it } from 'vitest';
import { computeAchievements, type Achievement } from './achievements';
import { FLUSH_EMOJIS } from './flush-emoji';
import type { DayCount, ProfileStats } from './types/stats';

/**
 * `computeAchievements` is pure and takes an injected clock, so every case here
 * is a fixed input and a fixed date. Nothing sleeps, nothing mocks the system
 * time, and the tenure ladder is asserted against a `now` that is written down
 * rather than against whenever the suite happens to run.
 */

const NOW = new Date('2026-08-05T12:00:00Z');

/** A profile with nothing in it. Every test starts here and overrides only the
 *  fields its badge actually reads, so a badge that starts depending on a new
 *  field fails loudly rather than silently reading a plausible default. */
function profile(over: Partial<ProfileStats> = {}): ProfileStats {
  return {
    did: 'did:plc:test',
    handle: 'test.example.com',
    totalCount: 0,
    firstFlushAt: null,
    lastFlushAt: null,
    days: [],
    currentStreak: 0,
    longestStreak: 0,
    streakActiveToday: false,
    hourHistogram: new Array<number>(24).fill(0),
    weekdayHistogram: new Array<number>(7).fill(0),
    emojiStats: [],
    buddies: [],
    ...over,
  };
}

function badge(stats: ProfileStats, id: string, now: Date = NOW): Achievement {
  const found = computeAchievements(stats, now).find((a) => a.id === id);
  if (!found) throw new Error(`no badge with id ${id}`);
  return found;
}

/** `days` entries for a run of consecutive dates starting at `from`. */
function run(from: string, length: number, count = 1): DayCount[] {
  const start = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length }, (_, i) => ({
    date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
    count,
  }));
}

describe('what can actually be completed', () => {
  const earnable = (stats: ProfileStats) =>
    computeAchievements(stats).filter((a) => a.category !== 'flair');

  it('gives every badge a category', () => {
    for (const a of computeAchievements(profile())) {
      expect(['achievement', 'flair']).toContain(a.category);
    }
  });

  it('keeps One True Emoji and Fickle out of the completable set', () => {
    // These two are the reason the split exists: 90% on one glyph and nothing
    // above 20% are opposite ends of one measurement. If either ever rejoins
    // the earnable list, "N of N unlocked" becomes unreachable again.
    const ids = earnable(profile()).map((a) => a.id);
    expect(ids).not.toContain('one-true-emoji');
    expect(ids).not.toContain('fickle');
  });

  it('cannot award both One True Emoji and Fickle to anyone', () => {
    // The claim behind the split, asserted directly rather than trusted. Walked
    // across the whole range of concentrations, since the boundary cases are
    // where a badly written pair of comparisons would let both through.
    for (let top = 0; top <= 100; top += 1) {
      const stats = profile({
        emojiStats: [
          { emoji: '💩', count: top },
          // Spread the remainder over four so no *other* glyph accidentally
          // dominates and changes which badge is being tested.
          ...['🚽', '🧻', '💨', '🫧'].map((emoji) => ({
            emoji,
            count: (100 - top) / 4,
          })),
        ],
      });
      const badges = computeAchievements(stats);
      const devoted = badges.find((a) => a.id === 'one-true-emoji')?.unlocked;
      const fickle = badges.find((a) => a.id === 'fickle')?.unlocked;
      expect(devoted && fickle).toBeFalsy();
    }
  });

  it('classifies the buddy ladder as flair, entry tier included', () => {
    // A buddy is a stranger's timing. Somebody can want one and have no way to
    // go and get one, which is the definition this split uses.
    const flairIds = computeAchievements(profile())
      .filter((a) => a.category === 'flair')
      .map((a) => a.id);
    for (const id of ['social', 'social-10', 'social-25', 'in-sync']) {
      expect(flairIds).toContain(id);
    }
  });

  it('classifies the date-gated and absence badges as flair', () => {
    const flairIds = computeAchievements(profile())
      .filter((a) => a.category === 'flair')
      .map((a) => a.id);
    // February 29th is up to 1,460 days away through nobody's fault, and The
    // Comeback rewards a month off, which every streak badge argues against.
    for (const id of ['leap-day', 'resolution', 'comeback']) {
      expect(flairIds).toContain(id);
    }
  });

  it('leaves every slow-but-monotonic ladder earnable', () => {
    // Slow is not the same as unreachable. Sewer Dragon is years out for
    // everybody today and is still a goal: the bar does not move, the progress
    // only rises, and nothing but persistence is in the way.
    const ids = earnable(profile()).map((a) => a.id);
    for (const id of [
      'twenty-five-hundred',
      'streak-365',
      'days-365',
      'landmark',
      'round-the-clock',
      'completionist',
    ]) {
      expect(ids).toContain(id);
    }
  });

  it('can hand one account every earnable badge at once', () => {
    // The whole point of the category. An account with enough of everything
    // must be able to clear the completable list — if any pair in it excludes
    // any other, this is where that shows up.
    const maxed = profile({
      totalCount: 5000,
      firstFlushAt: '2020-01-01T00:00:00Z',
      longestStreak: 400,
      days: [...run('2021-01-01', 400, 12)],
      hourHistogram: new Array<number>(24).fill(400),
      weekdayHistogram: new Array<number>(7).fill(400),
      emojiStats: FLUSH_EMOJIS.map((emoji) => ({ emoji, count: 50 })),
      buddies: [],
    });

    const missed = earnable(maxed).filter((a) => !a.unlocked);
    expect(missed.map((a) => a.name)).toEqual([]);
  });
});

describe('the list itself', () => {
  it('carries no duplicate ids', () => {
    // Ids are React keys in the grid and the only handle anything outside this
    // module has on a badge. Two tiles sharing one is invisible on screen.
    const ids = computeAchievements(profile()).map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('carries no duplicate names', () => {
    const names = computeAchievements(profile()).map((a) => a.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('is the same list whether or not anything is unlocked', () => {
    // The grid partitions into unlocked and locked; it never filters. A badge
    // that only appears once earned would make the section a list of things
    // already done rather than a list of things to do.
    const empty = computeAchievements(profile()).map((a) => a.id);
    const full = computeAchievements(
      profile({ totalCount: 99_999, longestStreak: 9_999 }),
    ).map((a) => a.id);
    expect(full).toEqual(empty);
  });

  it('gives every badge a progress inside 0..1 on absurd input', () => {
    // NaN and negatives become a CSS width in AchievementGrid.
    const nonsense = computeAchievements(
      profile({
        totalCount: Number.NaN,
        longestStreak: -50,
        hourHistogram: [],
        weekdayHistogram: [],
        emojiStats: [{ emoji: '🚽', count: Number.NaN }],
        days: [{ date: 'not-a-date', count: 3 }],
        buddies: [{ did: 'did:plc:x', handle: null, syncCount: Number.NaN, lastSyncAt: '' }],
      }),
    );
    for (const a of nonsense) {
      expect(Number.isFinite(a.progress)).toBe(true);
      expect(a.progress).toBeGreaterThanOrEqual(0);
      expect(a.progress).toBeLessThanOrEqual(1);
      expect(a.detail).not.toMatch(/NaN|Infinity|undefined/);
    }
  });

  it('survives an rpc that omitted every array', () => {
    // jsonb: a key the SQL did not emit is undefined at runtime whatever the
    // type says. This must not throw.
    const bare = {
      did: 'did:plc:test',
      handle: null,
      totalCount: 12,
    } as unknown as ProfileStats;
    expect(() => computeAchievements(bare)).not.toThrow();
    expect(badge(bare, 'ten').unlocked).toBe(true);
  });
});

describe('flush count tiers', () => {
  it('unlocks each tier at its threshold and not one short', () => {
    for (const [id, target] of [
      ['first-flush', 1],
      ['ten', 10],
      ['century', 100],
      ['two-fifty', 250],
      ['five-hundred', 500],
      ['thousand', 1000],
      ['twenty-five-hundred', 2500],
    ] as const) {
      expect(badge(profile({ totalCount: target }), id).unlocked).toBe(true);
      expect(badge(profile({ totalCount: target - 1 }), id).unlocked).toBe(false);
    }
  });

  it('drops the ratio from the detail once unlocked', () => {
    expect(badge(profile({ totalCount: 62 }), 'century').detail).toBe('62 / 100 flushes');
    expect(badge(profile({ totalCount: 1247 }), 'century').detail).toBe('1,247 flushes');
  });
});

describe('separate days and busiest day', () => {
  it('counts days with a flush, not flushes', () => {
    const days = run('2026-01-01', 50, 4);
    expect(badge(profile({ days }), 'days-50').unlocked).toBe(true);
    expect(badge(profile({ days }), 'days-50').detail).toBe('50 days');
  });

  it('ignores zero-count days', () => {
    const days = [...run('2026-01-01', 49), { date: '2026-03-01', count: 0 }];
    expect(badge(profile({ days }), 'days-50').unlocked).toBe(false);
  });

  it('takes the maximum for a single day, not the total', () => {
    const days = [
      { date: '2026-01-01', count: 2 },
      { date: '2026-01-02', count: 7 },
      { date: '2026-01-03', count: 1 },
    ];
    expect(badge(profile({ days }), 'busy-day-5').unlocked).toBe(true);
    expect(badge(profile({ days }), 'busy-day-10').unlocked).toBe(false);
    expect(badge(profile({ days }), 'busy-day-10').detail).toBe('7 / 10 flushes');
  });
});

describe('the comeback', () => {
  it('measures the silence between two flushing days', () => {
    // 40 clear days between the 1st and the 11th of the next month.
    const days = [
      { date: '2026-01-01', count: 1 },
      { date: '2026-02-11', count: 1 },
    ];
    const comeback = badge(profile({ days }), 'comeback');
    expect(comeback.unlocked).toBe(true);
    expect(comeback.detail).toBe('Back after 40 days');
  });

  it('does not count a gap that is still running', () => {
    // Somebody who left three months ago and has not returned has their
    // silence after the last entry, which is not a comeback.
    const days = run('2026-01-01', 5);
    const comeback = badge(profile({ days }), 'comeback', new Date('2026-08-05T12:00:00Z'));
    expect(comeback.unlocked).toBe(false);
    expect(comeback.detail).toBe('Longest gap: 0 days');
  });

  it('needs the full thirty days', () => {
    const short = [
      { date: '2026-01-01', count: 1 },
      { date: '2026-01-31', count: 1 },
    ];
    // Jan 1 to Jan 31 is 29 clear days between them.
    expect(badge(profile({ days: short }), 'comeback').unlocked).toBe(false);
  });

  it('ignores unparseable and out-of-order dates rather than inventing a gap', () => {
    const days = [
      { date: '2026-03-01', count: 1 },
      { date: 'nonsense!!', count: 1 },
      { date: '2026-01-01', count: 1 },
    ];
    expect(badge(profile({ days }), 'comeback').detail).toBe('Longest gap: 0 days');
  });
});

describe('calendar dates', () => {
  it('finds New Year and the leap day by month and day', () => {
    const days = [
      { date: '2024-02-29', count: 1 },
      { date: '2026-01-01', count: 2 },
    ];
    expect(badge(profile({ days }), 'resolution').unlocked).toBe(true);
    expect(badge(profile({ days }), 'leap-day').unlocked).toBe(true);
  });

  it('does not confuse the first of another month for New Year', () => {
    const days = [{ date: '2026-11-01', count: 3 }];
    expect(badge(profile({ days }), 'resolution').unlocked).toBe(false);
    expect(badge(profile({ days }), 'resolution').detail).toBe('Not on a January 1st yet');
  });
});

describe('hour and weekday coverage', () => {
  it('asks whether every bucket was visited, not how heavily', () => {
    const hourHistogram = new Array<number>(24).fill(1);
    const weekdayHistogram = new Array<number>(7).fill(1);
    expect(badge(profile({ hourHistogram }), 'round-the-clock').unlocked).toBe(true);
    expect(badge(profile({ weekdayHistogram }), 'full-week').unlocked).toBe(true);
  });

  it('is not fooled by one enormous bucket', () => {
    const hourHistogram = new Array<number>(24).fill(0);
    hourHistogram[9] = 5000;
    const covered = badge(profile({ hourHistogram }), 'round-the-clock');
    expect(covered.unlocked).toBe(false);
    expect(covered.detail).toBe('1 / 24 hours');
  });

  it('treats a short histogram as uncovered rather than as an error', () => {
    expect(badge(profile({ weekdayHistogram: [4, 4, 4] }), 'full-week').detail).toBe(
      '3 / 7 weekdays',
    );
  });
});

describe('the emoji ladder', () => {
  const used = (n: number) =>
    FLUSH_EMOJIS.slice(0, n).map((emoji) => ({ emoji, count: 1 }));

  it('counts distinct emoji, not rows', () => {
    // Fifteen rows all carrying the toilet is one emoji.
    const sameEmoji = Array.from({ length: 15 }, () => ({ emoji: '🚽', count: 1 }));
    expect(badge(profile({ emojiStats: sameEmoji }), 'emoji-collector').unlocked).toBe(false);
    expect(badge(profile({ emojiStats: sameEmoji }), 'emoji-collector').detail).toBe(
      '1 / 15 emoji',
    );
  });

  it('steps 5, 15, 30 and the whole palette', () => {
    expect(badge(profile({ emojiStats: used(5) }), 'emoji-5').unlocked).toBe(true);
    expect(badge(profile({ emojiStats: used(14) }), 'emoji-collector').unlocked).toBe(false);
    expect(badge(profile({ emojiStats: used(30) }), 'emoji-30').unlocked).toBe(true);
    expect(
      badge(profile({ emojiStats: used(FLUSH_EMOJIS.length) }), 'completionist').unlocked,
    ).toBe(true);
  });

  it('tracks Completionist against the live palette length', () => {
    // The description and the target come from the same array, so widening the
    // palette moves both together.
    expect(badge(profile(), 'completionist').description).toBe(
      `Use all ${FLUSH_EMOJIS.length} emoji`,
    );
  });

  it('wants both numbers for Both Kinds', () => {
    const one = [{ emoji: '1️⃣', count: 9 }];
    const both = [
      { emoji: '1️⃣', count: 9 },
      { emoji: '2️⃣', count: 4 },
    ];
    expect(badge(profile({ emojiStats: one }), 'both-kinds').unlocked).toBe(false);
    expect(badge(profile({ emojiStats: both }), 'both-kinds').unlocked).toBe(true);
  });

  it('counts pride flags but not the white flag', () => {
    const white = [{ emoji: '🏳️', count: 20 }];
    const pride = [{ emoji: '🏳️‍⚧️', count: 1 }];
    expect(badge(profile({ emojiStats: white }), 'pride').unlocked).toBe(false);
    expect(badge(profile({ emojiStats: pride }), 'pride').unlocked).toBe(true);
    expect(badge(profile({ emojiStats: pride }), 'pride').detail).toBe('Flag flown');
  });
});

describe('emoji character badges', () => {
  it('does not award One True Emoji on a sample of one', () => {
    // One flush is trivially 100% one emoji, which is the whole reason for the
    // floor.
    const single = profile({ totalCount: 1, emojiStats: [{ emoji: '💩', count: 1 }] });
    const devoted = badge(single, 'one-true-emoji');
    expect(devoted.unlocked).toBe(false);
    expect(devoted.detail).toBe('1 / 50 flushes');
  });

  it('awards it past the floor at ninety percent', () => {
    const stats = profile({
      emojiStats: [
        { emoji: '💩', count: 95 },
        { emoji: '🚽', count: 5 },
      ],
    });
    expect(badge(stats, 'one-true-emoji').unlocked).toBe(true);
    expect(badge(stats, 'one-true-emoji').detail).toBe('top emoji 95%');
    expect(badge(stats, 'fickle').unlocked).toBe(false);
  });

  it('awards Fickle when nothing dominates', () => {
    const spread = FLUSH_EMOJIS.slice(0, 10).map((emoji) => ({ emoji, count: 10 }));
    expect(badge(profile({ emojiStats: spread }), 'fickle').unlocked).toBe(true);
    expect(badge(profile({ emojiStats: spread }), 'fickle').detail).toBe('top emoji 10%');
  });

  it('divides by the emoji total rather than by totalCount', () => {
    // The route filters emojiStats through the allowlist, so the two disagree
    // for anyone holding a record written with an emoji we never offered.
    // Dividing by the bigger number would under-report every share.
    const stats = profile({
      totalCount: 400,
      emojiStats: [{ emoji: '💩', count: 60 }],
    });
    expect(badge(stats, 'one-true-emoji').detail).toBe('top emoji 100%');
    expect(badge(stats, 'one-true-emoji').unlocked).toBe(true);
  });
});

describe('buddies', () => {
  it('counts buddies for the social ladder and sync depth for In Sync', () => {
    const buddies = [
      { did: 'did:plc:a', handle: 'a', syncCount: 12, lastSyncAt: '2026-08-01T00:00:00Z' },
      { did: 'did:plc:b', handle: null, syncCount: 2, lastSyncAt: '2026-08-02T00:00:00Z' },
    ];
    const stats = profile({ buddies });
    expect(badge(stats, 'social').detail).toBe('2 / 5 buddies');
    expect(badge(stats, 'in-sync').unlocked).toBe(true);
    expect(badge(stats, 'in-sync').detail).toBe('12 syncs');
  });
});

describe('company time', () => {
  it('scales business hours by the weekday share', () => {
    const hourHistogram = new Array<number>(24).fill(0);
    for (let h = 9; h <= 16; h += 1) hourHistogram[h] = 10; // 80 business-hour
    const weekdayHistogram = [0, 20, 20, 20, 20, 20, 0]; // all weekday
    expect(badge(profile({ hourHistogram, weekdayHistogram }), 'company-time').detail).toBe(
      '80 flushes',
    );
  });

  it('is zero when the weekday histogram is empty rather than NaN', () => {
    const hourHistogram = new Array<number>(24).fill(10);
    const stats = profile({ hourHistogram, weekdayHistogram: [0, 0, 0, 0, 0, 0, 0] });
    expect(badge(stats, 'company-time').detail).toBe('0 / 25 flushes');
  });
});

describe('the tenure ladder', () => {
  const since = (iso: string) => profile({ firstFlushAt: iso });

  it('steps a month, a hundred days, a year and two years', () => {
    expect(badge(since('2026-07-01T00:00:00Z'), 'settled-in').unlocked).toBe(true);
    expect(badge(since('2026-07-20T00:00:00Z'), 'settled-in').unlocked).toBe(false);
    expect(badge(since('2026-01-01T00:00:00Z'), 'seasoned').unlocked).toBe(true);
    expect(badge(since('2025-08-04T00:00:00Z'), 'veteran').unlocked).toBe(true);
    expect(badge(since('2025-09-01T00:00:00Z'), 'veteran').unlocked).toBe(false);
    expect(badge(since('2024-08-04T00:00:00Z'), 'landmark').unlocked).toBe(true);
  });

  it('renames Veteran to Old Faithful without moving the id', () => {
    // The id is what the grid keys on and what any future reference would use.
    // Nothing persists it, so the rename is copy and nothing else.
    const old = badge(since('2020-01-01T00:00:00Z'), 'veteran');
    expect(old.name).toBe('Old Faithful');
    expect(old.emoji).toBe('⛲');
    expect(computeAchievements(profile()).some((a) => a.name === 'Veteran')).toBe(false);
  });

  it('treats a future or unparseable first flush as no tenure at all', () => {
    // The dataset is known to contain absurd created_at values.
    expect(badge(since('2099-01-01T00:00:00Z'), 'settled-in').detail).toBe('0 / 30 days');
    expect(badge(since('the beginning of time'), 'settled-in').detail).toBe('0 / 30 days');
    expect(badge(profile({ firstFlushAt: null }), 'settled-in').unlocked).toBe(false);
  });
});
