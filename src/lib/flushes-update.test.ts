import { describe, expect, it } from 'vitest';
import {
  DEFAULT_UPDATE_LINES,
  MAX_POST_GRAPHEMES,
  UPDATE_LINKS,
  buildUpdate,
  composeIntentUrl,
  measureUpdate,
  updateLines,
  type UpdateLineId,
  type UpdateStats,
} from './flushes-update';
import { TRANS_FLAG, type FundraiserTotal } from './fundraiser';

/**
 * The generator's whole job is to be true about numbers it did not compute, so
 * these tests are mostly about the absence of data rather than the presence of
 * it. A missing field in the stats payload is not hypothetical — three of them
 * are optional by design, because the RPC deploys separately from the app —
 * and the failure worth preventing is a post going out that says "undefined
 * flushers" or, worse, confidently says zero.
 */

const FULL: UpdateStats = {
  totalCount: 3020,
  flushesPerDay: 5.9,
  totalFlushers: 257,
  monthlyActiveFlushers: 43,
  dailyActiveFlushers: 3.1,
  newFlushers: 30,
  emojiStats: [
    { emoji: '🚽', count: 845 },
    { emoji: '💩', count: 784 },
  ],
  emojiTrends: [
    { emoji: '💩', count: 63, prevCount: 44, delta: 19, pctChange: 43.2 },
    { emoji: '🚽', count: 24, prevCount: 9, delta: 15, pctChange: 166.7 },
  ],
  leaderboard: [{ did: 'did:plc:a', count: 1053, handle: 'xan.lol' }],
  leaderboard30d: [{ did: 'did:plc:b', count: 59, handle: 'zschamis.com' }],
};

const MONEY: FundraiserTotal = {
  raisedUsd: 775,
  goalUsd: 1000,
  // The post says nothing about old goals — it names the one in force and
  // whether the money is past it — so this stays empty in every case below.
  pastGoalsUsd: [],
  source: 'live',
};

/** The text of one line by id, or undefined when the line was not offered. */
function lineText(
  id: UpdateLineId,
  stats: UpdateStats | null = FULL,
  money: FundraiserTotal | null = MONEY,
): string | undefined {
  return updateLines(stats, money).find((line) => line.id === id)?.text;
}

describe('updateLines', () => {
  it('writes every line it has the figures for', () => {
    const ids = updateLines(FULL, MONEY).map((line) => line.id);
    expect(ids).toEqual([
      'lead',
      'scale',
      'pace',
      'month',
      'emoji',
      'mover',
      'board',
      'fundraiser',
      'stance',
      'invite',
    ]);
  });

  it('keeps them in post order however the data arrives', () => {
    const ids = updateLines(FULL, null).map((line) => line.id);
    expect(ids).toEqual(ids.slice().sort((a, b) => ids.indexOf(a) - ids.indexOf(b)));
    expect(ids).not.toContain('fundraiser');
  });

  it('offers the three lines that are pure copy even with no stats at all', () => {
    const ids = updateLines(null, null).map((line) => line.id);
    expect(ids).toEqual(['lead', 'stance', 'invite']);
  });

  it('reads the stance off the shared constant, flag and all', () => {
    expect(lineText('stance')).toBe(`All-gender, always. ${TRANS_FLAG}`);
  });
});

describe('a missing figure drops its whole sentence', () => {
  it('drops the headline rather than printing half of it', () => {
    expect(lineText('scale', { ...FULL, totalFlushers: undefined })).toBeUndefined();
    expect(lineText('scale', { ...FULL, totalCount: undefined })).toBeUndefined();
  });

  it('drops the board when the top row is a bare DID', () => {
    expect(
      lineText('board', {
        ...FULL,
        leaderboard: [{ did: 'did:plc:a', count: 12 }],
        leaderboard30d: [{ did: 'did:plc:b', count: 4 }],
      }),
    ).toBeUndefined();
  });

  it('looks past an unnamed row to the first one with a handle', () => {
    expect(
      lineText('board', {
        ...FULL,
        leaderboard30d: [
          { did: 'did:plc:a', count: 90 },
          { did: 'did:plc:b', count: 12, handle: 'someone.example.com' },
        ],
      }),
    ).toBe('@someone.example.com is top of the 30-day board with 12 flushes.');
  });

  it('falls back to the all-time board when there is no 30-day one', () => {
    expect(lineText('board', { ...FULL, leaderboard30d: undefined })).toBe(
      '@xan.lol leads all time with 1,053 flushes.',
    );
  });

  it('never claims nobody is new when newFlushers is simply absent', () => {
    const text = lineText('month', { ...FULL, newFlushers: undefined });
    expect(text).toBe('43 people have flushed in the last 30 days.');
    expect(text).not.toContain('first time');
  });

  it('drops the pace line rather than reporting an unknown rate', () => {
    expect(lineText('pace', { ...FULL, flushesPerDay: undefined })).toBeUndefined();
  });

  it('still writes the pace line without the per-day population', () => {
    expect(lineText('pace', { ...FULL, dailyActiveFlushers: undefined })).toBe(
      '5.9 flushes a day, on average.',
    );
  });

  it('drops the fundraiser line when there is no total to show', () => {
    expect(lineText('fundraiser', FULL, null)).toBeUndefined();
  });
});

describe('the sentences that have more than one shape', () => {
  it('agrees with a count of one', () => {
    expect(
      lineText('scale', { ...FULL, totalCount: 1, totalFlushers: 1 }),
    ).toBe('1 flush from 1 person, all of it on the Atmosphere.');
    expect(lineText('month', { ...FULL, monthlyActiveFlushers: 1, newFlushers: 1 })).toBe(
      '1 person has flushed in the last 30 days, 1 of them for the first time.',
    );
  });

  it('groups thousands', () => {
    expect(lineText('emoji', { ...FULL, emojiStats: [{ emoji: '🚽', count: 12345 }] })).toBe(
      'Most-flushed emoji: 🚽, 12,345 times.',
    );
  });

  it('rounds the mover to a whole percent', () => {
    expect(lineText('mover')).toBe('Biggest mover: 💩, up 43% in 30 days.');
  });

  it('says which way a faller went', () => {
    expect(
      lineText('mover', {
        ...FULL,
        emojiTrends: [{ emoji: '🧻', count: 4, prevCount: 20, delta: -16, pctChange: -80 }],
      }),
    ).toBe('Biggest mover: 🧻, down 80% in 30 days.');
  });

  it('has a sentence for an emoji with no baseline instead of a percentage', () => {
    expect(
      lineText('mover', {
        ...FULL,
        emojiTrends: [{ emoji: '🪠', count: 4, prevCount: 0, delta: 4, pctChange: null }],
      }),
    ).toBe('Biggest mover: 🪠, which nobody had used at all until this month.');
  });

  it('is not a trend when nothing moved', () => {
    expect(
      lineText('mover', {
        ...FULL,
        emojiTrends: [{ emoji: '🚽', count: 9, prevCount: 9, delta: 0, pctChange: 0 }],
      }),
    ).toBeUndefined();
  });

  it('reads passing the goal as the good news it is', () => {
    expect(lineText('fundraiser', FULL, { ...MONEY, raisedUsd: 1240 })).toBe(
      '$1,240 raised for The Trevor Project, past our $1,000 goal.',
    );
  });

  it('says the total without a goal it does not have', () => {
    expect(lineText('fundraiser', FULL, { ...MONEY, goalUsd: 0 })).toBe(
      '$775 raised for The Trevor Project.',
    );
  });
});

describe('buildUpdate', () => {
  const lines = updateLines(FULL, MONEY);

  it('puts the link last, after a blank line', () => {
    const text = buildUpdate(lines, new Set(['scale']), 'https://flushes.app');
    expect(text).toBe(
      '3,020 flushes from 257 people, all of it on the Atmosphere.\n\nhttps://flushes.app',
    );
  });

  it('is the link alone when nothing is ticked, never an empty post', () => {
    expect(buildUpdate(lines, new Set(), 'https://flushes.app')).toBe('https://flushes.app');
  });

  it('writes the ticked lines in post order, not in tick order', () => {
    const text = buildUpdate(
      lines,
      new Set<UpdateLineId>(['invite', 'lead', 'emoji']),
      'https://flushes.app',
    );
    expect(text.split('\n').slice(0, 3)).toEqual([
      'Flushes update 🚽',
      'Most-flushed emoji: 🚽, 845 times.',
      'Sign in with Bluesky and flush.',
    ]);
  });

  it('fits inside a Bluesky post with the default ticks and the longest link', () => {
    const longest = UPDATE_LINKS.map((l) => l.href).sort((a, b) => b.length - a.length)[0];
    const text = buildUpdate(lines, new Set(DEFAULT_UPDATE_LINES), longest);
    expect(measureUpdate(text).fits).toBe(true);
  });
});

describe('measureUpdate', () => {
  it('counts an emoji as the one character Bluesky counts it as', () => {
    // Five codepoints, two UTF-16 pairs, one character to the limit. Counting
    // this with String.length would report 5 and refuse posts Bluesky accepts.
    expect(measureUpdate(TRANS_FLAG).used).toBe(1);
  });

  it('knows what does not fit, and by how much', () => {
    const over = 'a'.repeat(MAX_POST_GRAPHEMES + 7);
    expect(measureUpdate(over)).toMatchObject({ fits: false, overBy: 7, remaining: -7 });
  });

  it('does not call an empty draft a post that fits', () => {
    expect(measureUpdate('').fits).toBe(false);
  });

  it('counts a full-length draft as fitting exactly', () => {
    expect(measureUpdate('a'.repeat(MAX_POST_GRAPHEMES))).toMatchObject({
      fits: true,
      remaining: 0,
      overBy: 0,
    });
  });
});

describe('composeIntentUrl', () => {
  it('encodes the newlines and the hash a post is full of', () => {
    const url = composeIntentUrl('one\ntwo #three');
    expect(url).toBe('https://bsky.app/intent/compose?text=one%0Atwo%20%23three');
  });

  it('points every link at production, never at the testing copy', () => {
    for (const link of UPDATE_LINKS) {
      expect(link.href.startsWith('https://flushes.app')).toBe(true);
    }
  });
});
