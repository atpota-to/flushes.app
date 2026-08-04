/**
 * The single source of truth for the reaction emoji set.
 *
 * Deliberately a separate, much shorter list from `FLUSH_EMOJIS` rather than a
 * reuse of it. The two sets answer different questions: a flush emoji is the
 * author describing their own situation, so 30 options is a feature, whereas a
 * reaction is one tap on someone else's flush, and eight is already the most a
 * row of 44px buttons can hold on a phone without wrapping or scrolling. They
 * overlap (🚽 🧻 💩 💨 😌 🤢 are in both) but they are not the same list and
 * must not be derived from one another — widening the flush palette should not
 * silently widen the reaction bar, and the reaction bar's layout is what
 * constrains its length.
 *
 * As with the flush set, this is both the render palette and the write-time
 * validation allowlist. Records arriving from other people's PDSes are
 * untrusted: anyone can put any string in an `im.flushing.reaction`, so read
 * paths filter through `isAllowedReactionEmoji` before rendering.
 */

export const REACTION_EMOJIS = [
  '🚽', '🧻', '💩', '💨', '😌', '🤢', '🎉', '💯',
] as const;

export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

/** The reaction used when none was chosen, or when a stored one isn't recognised. */
export const DEFAULT_REACTION_EMOJI: ReactionEmoji = '🚽';

const REACTION_EMOJI_SET: ReadonlySet<string> = new Set(REACTION_EMOJIS);

export function isAllowedReactionEmoji(emoji: string): boolean {
  return REACTION_EMOJI_SET.has(emoji);
}

/** Narrow an untrusted value to a known reaction, falling back to the default. */
export function toReactionEmoji(value: unknown): ReactionEmoji {
  return typeof value === 'string' && isAllowedReactionEmoji(value)
    ? (value as ReactionEmoji)
    : DEFAULT_REACTION_EMOJI;
}
