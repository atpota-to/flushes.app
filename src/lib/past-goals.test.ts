import { describe, expect, it } from 'vitest';
import {
  describeGoalRows,
  formatGoalList,
  goalRowFigures,
  goalRowStatusText,
  toGoalRows,
  wholeDollars,
  type GoalRow,
} from './past-goals';

/**
 * The panel these back replaced a single comma-separated field, and most of
 * what is tested here is the thing that field could not do: say what a figure
 * will actually cause. A row that draws no mark is a correct outcome and an
 * invisible one, so the verdict on each row is the feature.
 */

/** Rows without going through the id counter, so a test can assert on shape. */
function rows(...values: string[]): GoalRow[] {
  return values.map((value, id) => ({ id, value }));
}

describe('wholeDollars', () => {
  it('reads a figure and floors it, the way the write path will', () => {
    expect(wholeDollars('1000', 1)).toBe(1000);
    expect(wholeDollars('  2500  ', 1)).toBe(2500);
    expect(wholeDollars('1000.6', 1)).toBe(1000);
  });

  it('is null for a box that does not hold a figure yet', () => {
    expect(wholeDollars('', 1)).toBeNull();
    expect(wholeDollars('   ', 1)).toBeNull();
    expect(wholeDollars('abc', 1)).toBeNull();
  });

  it('refuses a thousands separator rather than guessing at it', () => {
    // The field this replaced split on commas, so the habit of typing $1,000
    // as "1,000" filed a goal of one dollar. A comma is now a question.
    expect(wholeDollars('1,000', 1)).toBeNull();
  });

  it('holds each box to its own floor', () => {
    // Raised may be zero; a goal may not.
    expect(wholeDollars('0', 0)).toBe(0);
    expect(wholeDollars('0', 1)).toBeNull();
    expect(wholeDollars('-5', 0)).toBeNull();
  });
});

describe('describeGoalRows', () => {
  it('places a row on the track and says the money is past it', () => {
    expect(describeGoalRows(rows('1000'), 5000, 1240)).toEqual([
      { kind: 'marked', percent: 20, passed: true },
    ]);
  });

  it('says a row is ahead of the money when the goal was raised early', () => {
    expect(describeGoalRows(rows('1000'), 5000, 900)).toEqual([
      { kind: 'marked', percent: 20, passed: false },
    ]);
  });

  it('calls a row at or above the current goal hidden rather than wrong', () => {
    // Both are kept on the record — they are goals this campaign declared —
    // and neither draws, which is the state a bare list cannot show.
    const statuses = describeGoalRows(rows('5000', '9000'), 5000, 1240);
    expect(statuses.map((s) => s.kind)).toEqual(['hidden', 'hidden']);
  });

  it('flags the repeat, not the entry that was already there', () => {
    const statuses = describeGoalRows(rows('1000', '2500', '1000'), 5000, 4000);
    expect(statuses.map((s) => s.kind)).toEqual(['marked', 'marked', 'duplicate']);
  });

  it('treats a blank row as a blank row rather than a bad figure', () => {
    expect(describeGoalRows(rows(''), 5000, 1240)).toEqual([{ kind: 'empty' }]);
  });

  it('says nothing about placement while the goal box is mid-edit', () => {
    // The figure in the row is not wrong just because the goal is not readable
    // yet, so it is hidden rather than invalid.
    expect(describeGoalRows(rows('1000'), null, 1240)).toEqual([{ kind: 'hidden' }]);
  });

  it('is not passed when the total is unknown', () => {
    expect(describeGoalRows(rows('1000'), 5000, null)).toEqual([
      { kind: 'marked', percent: 20, passed: false },
    ]);
  });
});

describe('goalRowFigures', () => {
  it('drops blank rows, which are somebody undoing an Add', () => {
    expect(goalRowFigures(rows('1000', '', '2500'))).toEqual([1000, 2500]);
  });

  it('collapses a repeat rather than publishing it twice', () => {
    expect(goalRowFigures(rows('1000', '1000'))).toEqual([1000]);
  });

  it('refuses the whole list when one row is not a figure', () => {
    // All-or-nothing: silently dropping the mistyped row would publish a
    // shorter history than the list on screen shows.
    expect(goalRowFigures(rows('1000', 'oops'))).toBeNull();
    expect(goalRowFigures(rows('1000', '1,000'))).toBeNull();
  });

  it('is an empty list for a campaign whose goal has never moved', () => {
    expect(goalRowFigures([])).toEqual([]);
    expect(goalRowFigures(rows('', ''))).toEqual([]);
  });
});

describe('toGoalRows', () => {
  it('gives every row an id of its own, so removing one cannot shift another', () => {
    const built = toGoalRows([1000, 2500, 1000]);
    expect(built.map((row) => row.value)).toEqual(['1000', '2500', '1000']);
    expect(new Set(built.map((row) => row.id)).size).toBe(3);
  });
});

describe('the sentence under each row', () => {
  it('names the share of the track and whether it was passed', () => {
    expect(goalRowStatusText({ kind: 'marked', percent: 20, passed: true })).toContain(
      '20% along the track, and passed',
    );
    expect(goalRowStatusText({ kind: 'marked', percent: 20, passed: false })).toContain(
      'ahead of the money',
    );
  });

  it('explains a hidden row rather than only labelling it', () => {
    // The row is not an error and the sentence has to say so, or the only
    // reading left is that something is broken.
    expect(goalRowStatusText({ kind: 'hidden' })).toContain('no mark on the bar');
    expect(goalRowStatusText({ kind: 'hidden' })).toContain('Kept');
  });
});

describe('formatGoalList', () => {
  it('says none rather than nothing, so the line still reads', () => {
    expect(formatGoalList([])).toBe('none');
  });

  it('is money, not bare figures', () => {
    expect(formatGoalList([1000, 2500])).toBe('$1,000, $2,500');
  });
});
