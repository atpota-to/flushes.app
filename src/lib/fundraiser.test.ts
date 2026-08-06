import { describe, expect, it } from 'vitest';
import {
  TRANS_FLAG,
  checkpointNote,
  goalCheckpoints,
  goalsNote,
  metGoals,
  parseFundraiserRecord,
  parseLiveFundraiser,
  withPastGoals,
  type FundraiserTotal,
} from './fundraiser';

/**
 * The trans flag is the one string in this repo that cannot be checked by
 * reading it.
 *
 * It renders as a single glyph and is five codepoints, three of which are
 * invisible: a variation selector, a zero-width joiner, another variation
 * selector. Editors, terminals, copy-paste between apps and "helpful"
 * normalisation passes all drop those silently, and every way of losing one
 * leaves a string that still looks plausible in a diff. Dropping the joiner
 * renders 🏳 ⚧ as two separate glyphs on a button asking for money for trans
 * youth, which is the failure worth a test.
 *
 * So this asserts the sequence by codepoint rather than against another
 * literal — comparing one literal to another would pass happily if both were
 * corrupted by the same paste.
 */
describe('TRANS_FLAG', () => {
  it('is the five codepoints of the transgender flag ZWJ sequence', () => {
    expect([...TRANS_FLAG].map((c) => c.codePointAt(0))).toEqual([
      0x1f3f3, // WAVING WHITE FLAG
      0xfe0f, // VARIATION SELECTOR-16, the one that makes it emoji rather than text
      0x200d, // ZERO WIDTH JOINER
      0x26a7, // MALE WITH STROKE AND MALE AND FEMALE SIGN, the transgender symbol
      0xfe0f, // VARIATION SELECTOR-16 again, for the symbol
    ]);
  });

  it('is one grapheme, so a button label cannot be split across two glyphs', () => {
    const graphemes = [...new Intl.Segmenter('en').segment(TRANS_FLAG)];
    expect(graphemes).toHaveLength(1);
  });
});

/**
 * The goal is read live, so raising it silently rewrites the bar — a campaign
 * that had just filled a $1,000 track drops to a fifth full against $5,000 with
 * nothing saying the first thousand was ever asked for. These are the rules
 * that stop the achievement being erased by the decision to aim higher.
 */
const TOTAL: FundraiserTotal = {
  raisedUsd: 1_240,
  goalUsd: 5_000,
  pastGoalsUsd: [1_000],
  source: 'live',
};

describe('past goals, off the wire', () => {
  it('sorts and dedupes them, so a hand-edited list draws in order', () => {
    const record = parseFundraiserRecord({
      raisedUsd: 1_240,
      goalUsd: 5_000,
      pastGoalsUsd: [5_000, 1_000, 1_000, 2_500],
      updatedAt: '2026-08-05T12:00:00.000Z',
    });
    expect(record?.pastGoalsUsd).toEqual([1_000, 2_500, 5_000]);
  });

  it('drops a bad entry without dropping the total with it', () => {
    // The asymmetry that matters: an unreadable figure kills the record,
    // because half a total is a different number. An unreadable decoration on
    // top of a good total is just a decoration that does not draw.
    const record = parseFundraiserRecord({
      raisedUsd: 900,
      goalUsd: 1_000,
      pastGoalsUsd: [500, 'five hundred', -1, 0, null],
      updatedAt: '2026-08-05T12:00:00.000Z',
    });
    expect(record).not.toBeNull();
    expect(record?.raisedUsd).toBe(900);
    expect(record?.pastGoalsUsd).toEqual([500]);
  });

  it('is an empty list when the record has never carried one', () => {
    const record = parseFundraiserRecord({
      raisedUsd: 900,
      goalUsd: 1_000,
      updatedAt: '2026-08-05T12:00:00.000Z',
    });
    expect(record?.pastGoalsUsd).toEqual([]);
  });

  it('is empty from the live endpoint, which has no memory of them', () => {
    const live = parseLiveFundraiser({
      total_raised: 900,
      goal: 1_000,
      currency_code: 'USD',
    });
    expect(live?.pastGoalsUsd).toEqual([]);
  });

  it('moves the history onto live figures without touching the money', () => {
    const live = parseLiveFundraiser({
      total_raised: 1_240,
      goal: 5_000,
      currency_code: 'USD',
    })!;
    const merged = withPastGoals(live, [1_000]);

    expect(merged.pastGoalsUsd).toEqual([1_000]);
    expect(merged.raisedUsd).toBe(1_240);
    expect(merged.goalUsd).toBe(5_000);
    expect(merged.source).toBe('live');
  });
});

describe('goalCheckpoints', () => {
  it('places an old goal at its share of the current track', () => {
    expect(goalCheckpoints(TOTAL)).toEqual([
      { amountUsd: 1_000, percent: 20, passed: true },
    ]);
  });

  it('draws nothing while the goal has never moved', () => {
    expect(goalCheckpoints({ ...TOTAL, pastGoalsUsd: [] })).toEqual([]);
  });

  it('drops a goal at or above the current one, which has no place on the track', () => {
    // 5,000 is the goal in force, not a past one; 9,000 is the shape of a goal
    // that was lowered, and pinning it to the end would imply it was met.
    const checkpoints = goalCheckpoints({
      ...TOTAL,
      pastGoalsUsd: [1_000, 5_000, 9_000],
    });
    expect(checkpoints.map((c) => c.amountUsd)).toEqual([1_000]);
  });

  it('marks a goal raised before it was met as not passed', () => {
    const early = goalCheckpoints({
      ...TOTAL,
      raisedUsd: 900,
      pastGoalsUsd: [1_000],
    });
    expect(early[0]?.passed).toBe(false);
  });

  it('has nothing to measure against without figures', () => {
    expect(goalCheckpoints(null)).toEqual([]);
    expect(goalCheckpoints({ ...TOTAL, goalUsd: 0 })).toEqual([]);
  });
});

describe('checkpointNote', () => {
  it('says the goal was passed, in the words the update post uses', () => {
    expect(checkpointNote(goalCheckpoints(TOTAL))).toBe('Past our $1,000 goal.');
  });

  it('joins several without an Oxford comma, and pluralises', () => {
    const note = checkpointNote(
      goalCheckpoints({ ...TOTAL, raisedUsd: 4_000, pastGoalsUsd: [1_000, 2_500] }),
    );
    expect(note).toBe('Past our $1,000 and $2,500 goals.');
  });

  it('says nothing about a mark the money has not reached', () => {
    // The one plainly false sentence this component could print: "past our
    // $1,000 goal" under a bar sitting at $900.
    const early = goalCheckpoints({ ...TOTAL, raisedUsd: 900, pastGoalsUsd: [1_000] });
    expect(checkpointNote(early)).toBeNull();
  });

  it('says nothing at all when there are no marks', () => {
    expect(checkpointNote([])).toBeNull();
  });
});

/**
 * The goal-less bar's version of a milestone.
 *
 * The whole difference from `goalCheckpoints` is the current goal. On a track
 * it is the far end rather than a mark on it; with no track it is simply the
 * most recent goal to have been met, and excluding it would mean the $1,000
 * this campaign actually hit showed up nowhere on the site.
 */
describe('metGoals', () => {
  it('counts the current goal once the money reaches it', () => {
    // The case that matters today: goal met, no past goals filed, nobody has
    // touched /admin. The site should still say it happened.
    expect(metGoals({ ...TOTAL, raisedUsd: 1_240, goalUsd: 1_000, pastGoalsUsd: [] })).toEqual([
      1_000,
    ]);
  });

  it('does not count a goal the money has not reached', () => {
    expect(metGoals({ ...TOTAL, raisedUsd: 900, goalUsd: 1_000, pastGoalsUsd: [] })).toEqual([]);
  });

  it('counts it exactly at the goal, which is the moment it was met', () => {
    expect(metGoals({ ...TOTAL, raisedUsd: 1_000, goalUsd: 1_000, pastGoalsUsd: [] })).toEqual([
      1_000,
    ]);
  });

  it('merges the past goals with the current one, ascending and deduped', () => {
    expect(
      metGoals({ ...TOTAL, raisedUsd: 6_000, goalUsd: 5_000, pastGoalsUsd: [1_000, 5_000] }),
    ).toEqual([1_000, 5_000]);
  });

  it('leaves out a past goal raised before it was met', () => {
    // $5,000 is on the record and is not a milestone until the money gets
    // there — unlike goalCheckpoints, which still draws it, ahead of the fill.
    expect(
      metGoals({ ...TOTAL, raisedUsd: 1_200, goalUsd: 9_000, pastGoalsUsd: [1_000, 5_000] }),
    ).toEqual([1_000]);
  });

  it('ignores a page with no goal set rather than counting zero as met', () => {
    expect(metGoals({ ...TOTAL, raisedUsd: 900, goalUsd: 0, pastGoalsUsd: [] })).toEqual([]);
  });

  it('has nothing to report without figures', () => {
    expect(metGoals(null)).toEqual([]);
  });
});

describe('goalsNote', () => {
  it('is the same sentence both modes print', () => {
    // checkpointNote delegates here, so the track and the goal-less card
    // cannot word one milestone two ways.
    expect(goalsNote([1_000])).toBe('Past our $1,000 goal.');
    expect(checkpointNote(goalCheckpoints(TOTAL))).toBe(goalsNote([1_000]));
  });

  it('joins several without an Oxford comma, and pluralises', () => {
    expect(goalsNote([1_000, 2_500, 5_000])).toBe(
      'Past our $1,000, $2,500 and $5,000 goals.',
    );
  });

  it('is null for nothing to say', () => {
    expect(goalsNote([])).toBeNull();
  });
});
