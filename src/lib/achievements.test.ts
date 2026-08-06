import { describe, expect, it } from 'vitest';
import {
  computeAchievements,
  isCustomFlushText,
  toAchievementCards,
  type Achievement,
} from './achievements';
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

describe('buddies', () => {
  const buddies = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      did: `did:plc:${i}`,
      handle: `b${i}`,
      syncCount: 2,
      lastSyncAt: '2026-08-01T00:00:00Z',
    }));

  it('counts how many people, not how many syncs', () => {
    // Somebody with two buddies they sync with constantly still has two.
    const stats = profile({
      buddies: [
        { did: 'did:plc:a', handle: 'a', syncCount: 40, lastSyncAt: '2026-08-01T00:00:00Z' },
        { did: 'did:plc:b', handle: null, syncCount: 30, lastSyncAt: '2026-08-02T00:00:00Z' },
      ],
    });
    expect(badge(stats, 'social').detail).toBe('2 / 5 buddies');
  });

  it('steps at five and ten and stops there', () => {
    expect(badge(profile({ buddies: buddies(5) }), 'social').unlocked).toBe(true);
    expect(badge(profile({ buddies: buddies(9) }), 'social-10').unlocked).toBe(false);
    expect(badge(profile({ buddies: buddies(10) }), 'social-10').unlocked).toBe(true);
    // Networked at 25 and In Sync were retired: 257 accounts have ever flushed
    // and most have flushed once, so the pool that could become a buddy is too
    // small for either to be a thing somebody can go and do.
    const ids = computeAchievements(profile()).map((a) => a.id);
    expect(ids).not.toContain('social-25');
    expect(ids).not.toContain('in-sync');
  });
});

describe('what the author wrote', () => {
  const authored = (custom: number, counted = custom) => ({ custom, counted });

  it('reads zero while the crawl is still out', () => {
    // The badges render before the records land. Zero, not a crash and not a
    // guess from the index, which does not carry the text at all.
    expect(badge(profile({ totalCount: 900 }), 'said-something').unlocked).toBe(false);
    // "1 flush", not "1 flushes": threshold() pluralises on the target.
    expect(badge(profile({ totalCount: 900 }), 'said-something').detail).toBe('0 / 1 flush');
  });

  it('steps at one, ten and fifty', () => {
    const at = (custom: number, id: string) =>
      computeAchievements(profile(), NOW, authored(custom)).find((a) => a.id === id)!;
    expect(at(1, 'said-something').unlocked).toBe(true);
    expect(at(0, 'said-something').unlocked).toBe(false);
    expect(at(10, 'chatty').unlocked).toBe(true);
    expect(at(9, 'chatty').unlocked).toBe(false);
    expect(at(50, 'storyteller').unlocked).toBe(true);
    expect(at(49, 'storyteller').detail).toBe('49 / 50 flushes');
  });
});

describe('isCustomFlushText', () => {
  it('treats the composer default as not custom, however it was stored', () => {
    // 'is flushing' is what the composer writes for an empty box. It also
    // rewrites a bare 'is' and a typed 'flushing' into the same string, and
    // older records stored the word with no prefix at all.
    for (const text of ['is flushing', 'flushing', 'IS FLUSHING', '  is   flushing  ', 'is', '']) {
      expect(isCustomFlushText(text)).toBe(false);
    }
  });

  it('counts anything the author actually typed', () => {
    for (const text of [
      'is having a rough one',
      'is flushing twice',
      'having a rough one',
      'is not flushing',
    ]) {
      expect(isCustomFlushText(text)).toBe(true);
    }
  });

  it('is false for anything that is not a string', () => {
    for (const value of [null, undefined, 42, {}, []]) {
      expect(isCustomFlushText(value)).toBe(false);
    }
  });
});

describe('stacking ladders into cards', () => {
  const cards = (stats: ProfileStats, authored = { custom: 0, counted: 0 }) =>
    toAchievementCards(computeAchievements(stats, NOW, authored));

  const card = (stats: ProfileStats, id: string) => {
    const found = cards(stats).find((c) => c.id === id);
    if (!found) throw new Error(`no card with id ${id}`);
    return found;
  };

  it('folds forty-nine badges into nineteen cards', () => {
    // The point of the exercise. If this number climbs, a ladder has come
    // apart into loose tiles somewhere.
    const all = computeAchievements(profile(), NOW);
    expect(all).toHaveLength(49);
    expect(cards(profile())).toHaveLength(19);
  });

  it('loses no badge on the way', () => {
    const all = computeAchievements(profile(), NOW);
    const flattened = cards(profile()).flatMap((c) => c.tiers.map((t) => t.id));
    expect(flattened.slice().sort()).toEqual(all.map((a) => a.id).slice().sort());
  });

  it('wears the highest rung reached as its face', () => {
    // 1,054 flushes clears 1, 10, 100, 250, 500 and 1,000 but not 2,500.
    const flushes = card(profile({ totalCount: 1054 }), 'flushes');
    expect(flushes.face.name).toBe('Porcelain Legend');
    expect(flushes.reached).toBe(6);
    expect(flushes.tiers).toHaveLength(7);
  });

  it('points at the next rung up, which is what the bar draws', () => {
    const flushes = card(profile({ totalCount: 1054 }), 'flushes');
    expect(flushes.next?.name).toBe('Sewer Dragon');
    expect(flushes.next?.detail).toBe('1,054 / 2,500 flushes');
  });

  it('shows the lowest rung on an untouched ladder rather than nothing', () => {
    // An unstarted card still has to say what the thing to go and do is.
    const flushes = card(profile(), 'flushes');
    expect(flushes.face.name).toBe('First Flush');
    expect(flushes.reached).toBe(0);
    expect(flushes.next?.name).toBe('First Flush');
  });

  it('has no next rung once a ladder is finished', () => {
    const finished = card(profile({ totalCount: 99_999 }), 'flushes');
    expect(finished.reached).toBe(7);
    expect(finished.face.name).toBe('Sewer Dragon');
    expect(finished.next).toBeNull();
  });

  it('leaves a badge with no ladder as a card of one', () => {
    // Round the Clock and Full Week look like a pair and are not one: they read
    // different histograms and neither implies the other.
    for (const id of ['round-the-clock', 'full-week', 'pride', 'leap-day']) {
      const solo = card(profile(), id);
      expect(solo.tiers).toHaveLength(1);
      expect(solo.face.id).toBe(id);
    }
  });

  it('keeps a ladder where its lowest rung sat', () => {
    // Order is the display order, and a stack must not jump the queue.
    expect(cards(profile())[0].id).toBe('flushes');
  });

  it('counts rungs by scanning, not by assuming a prefix', () => {
    // Every ladder today unlocks bottom-up, so `reached` could have been read
    // off the first locked index. A hand-built list with a hole in it proves
    // the scan is what runs.
    const holed: Achievement[] = [
      { id: 'a', name: 'A', description: '', emoji: '1', group: 'g', progress: 1, unlocked: true, detail: '' },
      { id: 'b', name: 'B', description: '', emoji: '2', group: 'g', progress: 0, unlocked: false, detail: '' },
      { id: 'c', name: 'C', description: '', emoji: '3', group: 'g', progress: 1, unlocked: true, detail: '' },
    ];
    const [only] = toAchievementCards(holed);
    expect(only.reached).toBe(2);
    // The face is the highest unlocked rung, which is C rather than A.
    expect(only.face.id).toBe('c');
    // The next one to climb is the lowest still locked.
    expect(only.next?.id).toBe('b');
  });

  it('survives a list that is not one', () => {
    expect(toAchievementCards(undefined as unknown as Achievement[])).toEqual([]);
  });
});

describe('every badge can be earned', () => {
  it('hands one account enough of everything and expects a clean sweep', () => {
    // The property the list must keep. It was briefly false: One True Emoji
    // wanted 90% of your flushes on one glyph while Fickle wanted nothing above
    // 20%, so no account could hold both and "N of N unlocked" was unreachable
    // for everybody. Both are gone; this is what stops the next pair like them
    // from landing quietly.
    const maxed = profile({
      totalCount: 5000,
      firstFlushAt: '2020-01-01T00:00:00Z',
      longestStreak: 400,
      // Two runs with a long silence between them: 400 separate days, twelve
      // flushes on each, a February 29th, a January 1st, and a gap to come back
      // from.
      days: [...run('2024-02-29', 200, 12), ...run('2025-01-01', 200, 12)],
      hourHistogram: new Array<number>(24).fill(400),
      weekdayHistogram: new Array<number>(7).fill(400),
      emojiStats: FLUSH_EMOJIS.map((emoji) => ({ emoji, count: 50 })),
      buddies: Array.from({ length: 12 }, (_, i) => ({
        did: `did:plc:${i}`,
        handle: `b${i}`,
        syncCount: 4,
        lastSyncAt: '2026-08-01T00:00:00Z',
      })),
    });

    const swept = computeAchievements(maxed, NOW, { custom: 60, counted: 5000 });
    expect(swept.filter((a) => !a.unlocked).map((a) => a.name)).toEqual([]);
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
