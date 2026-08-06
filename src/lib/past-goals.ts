/**
 * The past-goal list, as rows to edit rather than figures to publish.
 *
 * Split from the panel that draws it for the reason `flushes-update` is split
 * from the composer: everything here is a pure function of what is in the
 * boxes, all of it is worth testing, and none of it needs React to be true.
 *
 * The thing this module exists to prevent: a list of bare figures that says
 * nothing about what any of them will DO. A past goal at or above the current
 * one is kept and draws no mark — correct, and completely invisible in a field
 * reading "1000, 5000, 9000". Every row gets a verdict here so the panel can
 * print it.
 */

import { formatUsd } from './fundraiser';

/**
 * One row, as typed.
 *
 * Held as a string for the same reason the Raised and Goal boxes are: a
 * controlled numeric input whose state is a number cannot hold an empty field
 * or a half-typed one.
 *
 * The id is what keeps React from reusing a row's DOM for a different figure.
 * Keyed by value instead, removing the first of "1000, 2500" would leave the
 * "1000" input in place holding 2500 — and if either row had focus, the cursor
 * would stay in a box that had quietly become a different entry.
 */
export interface GoalRow {
  id: number;
  value: string;
}

/**
 * Ids come from a counter rather than the index, and never from the value.
 *
 * Module-level, and safe: rows are only ever minted in an effect or an event
 * handler, never while rendering, so the server and the hydrating client do not
 * each draw from it and disagree.
 */
let nextRowId = 0;

/** Stored figures, as rows to edit. */
export function toGoalRows(goals: number[]): GoalRow[] {
  return goals.map((amount) => ({ id: nextRowId++, value: String(amount) }));
}

/** One more row, empty, for a figure being added by hand. */
export function emptyGoalRow(): GoalRow {
  return { id: nextRowId++, value: '' };
}

/**
 * What a row will do, which is the whole reason this is a list and not a text
 * field.
 *
 * `hidden` is the interesting one: a past goal at or above the current one is
 * kept but draws nothing, because a mark at the end of the track would say a
 * goal was met when the campaign is only just aiming at it.
 */
export type GoalRowStatus =
  | { kind: 'empty' }
  | { kind: 'invalid' }
  | { kind: 'duplicate' }
  | { kind: 'hidden' }
  | { kind: 'marked'; percent: number; passed: boolean };

/**
 * A box's figure, as whole dollars, or null while it does not hold one.
 *
 * `floor` in the same breath as the check, because every figure on this page is
 * whole dollars and the write path floors them anyway — reading "1000.6" as
 * 1000 here means the row's verdict and the published record agree about what
 * was typed.
 */
export function wholeDollars(value: string, min: number): number | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  // Commas rejected outright rather than stripped. "1,000" could be one figure
  // typed with a separator or two figures typed into one box, and the field
  // this replaced used to guess — it split on commas, so a habit produced a
  // goal of one dollar. One figure per box now, and a comma is a question
  // rather than an answer.
  if (trimmed.includes(',')) return null;
  const amount = Number(trimmed);
  if (!Number.isFinite(amount) || amount < min) return null;
  return Math.floor(amount);
}

/**
 * Every row's verdict, in row order.
 *
 * Takes the whole list because two of the verdicts are about a row's
 * neighbours rather than about the row: `duplicate` needs the rows above it,
 * and every `marked` percentage is a share of the goal being published rather
 * than the one on the record.
 */
export function describeGoalRows(
  rows: GoalRow[],
  goalUsd: number | null,
  raisedUsd: number | null,
): GoalRowStatus[] {
  const seen = new Set<number>();

  return rows.map((row) => {
    if (row.value.trim() === '') return { kind: 'empty' as const };

    const amount = wholeDollars(row.value, 1);
    if (amount === null) return { kind: 'invalid' as const };

    // First occurrence wins, so the row flagged is the one that repeats rather
    // than the one that was already there.
    if (seen.has(amount)) return { kind: 'duplicate' as const };
    seen.add(amount);

    // Without a usable goal there is no track to place it on. Not an error —
    // the goal box is simply mid-edit — so the row says nothing rather than
    // accusing the figure in it of something.
    if (goalUsd === null || goalUsd <= 0 || amount >= goalUsd) {
      return { kind: 'hidden' as const };
    }

    return {
      kind: 'marked' as const,
      percent: Math.round((amount / goalUsd) * 100),
      passed: raisedUsd !== null && raisedUsd >= amount,
    };
  });
}

/**
 * The rows as figures to publish, or null if any of them is not one.
 *
 * Blank rows are dropped rather than refused: an empty row is somebody who
 * pressed Add and changed their mind, and making them press Remove to undo
 * pressing Add would be a rule with no purpose.
 *
 * Everything else is all-or-nothing. Quietly dropping the entry somebody
 * mistyped would publish a shorter history than the list they are looking at
 * shows, which is the failure where the screen and the record disagree and only
 * the record is real.
 */
export function goalRowFigures(rows: GoalRow[]): number[] | null {
  const figures: number[] = [];

  for (const row of rows) {
    if (row.value.trim() === '') continue;
    const amount = wholeDollars(row.value, 1);
    if (amount === null) return null;
    if (!figures.includes(amount)) figures.push(amount);
  }

  return figures;
}

/** What a row's verdict reads as under its box. */
export function goalRowStatusText(status: GoalRowStatus): string {
  switch (status.kind) {
    case 'empty':
      return 'Empty — this row is dropped when you publish.';
    case 'invalid':
      return 'Not a whole dollar figure. One figure per row, digits only, no commas.';
    case 'duplicate':
      return 'Already in the list above.';
    case 'hidden':
      return 'At or above the current goal, so no mark on the bar. Kept, and it appears if the goal ever climbs past it.';
    case 'marked':
      return status.passed
        ? `Marked at ${status.percent}% along the track, and passed.`
        : `Marked at ${status.percent}% along the track, ahead of the money so far.`;
  }
}

/** The list as one line, for saying what is on the record right now. */
export function formatGoalList(goals: number[]): string {
  if (goals.length === 0) return 'none';
  return goals.map((amount) => formatUsd(amount)).join(', ');
}
