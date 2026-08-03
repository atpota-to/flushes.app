/**
 * Turns a flush's ordinal — its 1-based position in its author's own history —
 * into a badge, or into nothing at all.
 *
 * Ordinals come from `get_flush_ordinals`; this module is the whole of the
 * policy for which ones are worth pointing at. It is deliberately stingy.
 * Roughly one flush in a hundred is a milestone, and that scarcity is the
 * entire value of the badge: a marker that fires on every row is decoration,
 * one that fires rarely is a small event. `null` is the normal answer.
 *
 * Pure and dependency-free, so the feed, the permalink page and the OG image
 * can all reach the same verdict without agreeing on anything but the number.
 */

export type MilestoneKind = 'first' | 'hundred' | 'thousand' | 'meme';

export interface Milestone {
  ordinal: number;
  kind: MilestoneKind;
  emoji: string;
  label: string;
}

/**
 * Numbers that are a milestone for reasons entirely unrelated to arithmetic.
 * Kept as data so the joke can be extended without touching the branching.
 */
const MEME_ORDINALS: ReadonlySet<number> = new Set([69, 420]);

/**
 * The English ordinal suffix for a whole number.
 *
 * The 11/12/13 check comes first and is the reason this is a function rather
 * than a lookup on the last digit. Eleven, twelve and thirteen end in 1, 2 and
 * 3 but take "th", and every hundred repeats the exception — 111th, 212th,
 * 1013th. Testing `n % 100` before `n % 10` is what makes that fall out
 * automatically instead of needing a special case per century.
 */
export function ordinalSuffix(n: number): string {
  const lastTwo = Math.abs(n) % 100;
  if (lastTwo >= 11 && lastTwo <= 13) return 'th';

  switch (Math.abs(n) % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
}

/**
 * "1,000th", "42nd", "111th".
 *
 * The locale is pinned to en-US rather than left to the environment because
 * the suffix this concatenates is English: "1 000ème" with a "th" glued on
 * would be worse than an unlocalised number. Pinning also keeps the string
 * identical between the server render and the hydration pass, which a
 * host-locale-dependent `toLocaleString()` does not guarantee.
 */
export function formatOrdinal(n: number): string {
  return `${n.toLocaleString('en-US')}${ordinalSuffix(n)}`;
}

/**
 * The milestone for an ordinal, or null if it is an ordinary flush.
 *
 * The rules overlap, so the order below is the specification, not an
 * implementation detail: 1000 satisfies both the thousand rule and the hundred
 * rule, and the 1,000th flush should not be announced as a mere hundredth.
 * Precedence runs rarest-first — first, then thousand, then hundred, then the
 * two meme numbers — and each branch returns, so no later rule can overwrite
 * an earlier verdict.
 */
export function milestoneFor(ordinal: number): Milestone | null {
  // Ordinals are 1-based positions. Zero, negatives, fractions and NaN mean
  // the caller has something other than an ordinal, and inventing a badge for
  // it would be worse than showing none.
  if (!Number.isInteger(ordinal) || ordinal < 1) return null;

  if (ordinal === 1) {
    return { ordinal, kind: 'first', emoji: '🎉', label: 'first flush' };
  }

  if (ordinal % 1000 === 0) {
    return {
      ordinal,
      kind: 'thousand',
      emoji: '👑',
      label: `${formatOrdinal(ordinal)} flush`,
    };
  }

  if (ordinal % 100 === 0) {
    return {
      ordinal,
      kind: 'hundred',
      emoji: '💯',
      label: `${formatOrdinal(ordinal)} flush`,
    };
  }

  if (MEME_ORDINALS.has(ordinal)) {
    return {
      ordinal,
      kind: 'meme',
      emoji: '😎',
      label: `${formatOrdinal(ordinal)} flush`,
    };
  }

  return null;
}
