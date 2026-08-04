/**
 * The single source of truth for the reaction emoji set.
 *
 * This module used to hold a deliberately separate, much shorter list of eight,
 * on the argument that a reaction is one tap on someone else's flush and eight
 * is the most a row of 44px buttons can hold on a phone. Half of that argument
 * was about the palette and half was about the layout, and only the layout half
 * was true: what the picker can show *at rest* is a layout question, now
 * answered by `QUICK_REACTION_EMOJIS` and a toggle that reveals the rest, which
 * leaves the set itself free to be the whole palette. Somebody who reaches for
 * 🍦 or 🏳️‍⚧️ on their own flushes can reach for it on yours.
 *
 * So the set is `FLUSH_EMOJIS` — and derived from it rather than copied, which
 * is what keeps them from drifting apart again: `ReactionEmoji` IS `FlushEmoji`
 * plus the two below, so a thirty-first flush emoji is a thirty-first reaction
 * with no second edit, including the spoken name every picker button needs.
 *
 * As with the flush set, this is both the render palette and the write-time
 * validation allowlist. Records arriving from other people's PDSes are
 * untrusted: anyone can put any string in an `im.flushing.reaction`, so read
 * paths filter through `isAllowedReactionEmoji` before rendering.
 */

import { FLUSH_EMOJIS, FLUSH_EMOJI_LABELS } from './flush-emoji';

/**
 * The two the old eight had that the flush palette does not.
 *
 * They stay because widening an allowlist is additive and narrowing one is not:
 * `isAllowedReactionEmoji` is a *read* filter as much as a write one, so
 * dropping these would not merely retire them from the picker — it would hide
 * every 🎉 and 💯 already written into somebody's repo, and leave a viewer
 * holding one of them with no button to press to take it back.
 */
const LEGACY_REACTION_EMOJIS = ['🎉', '💯'] as const;

export const REACTION_EMOJIS = [...FLUSH_EMOJIS, ...LEGACY_REACTION_EMOJIS] as const;

export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

/**
 * What the picker shows before anyone asks for more.
 *
 * The eight this module used to contain, in the order it contained them, so the
 * reel a returning user meets is the one they already know and the rest is
 * something they can go and find. Order here is not honoured directly — the
 * picker filters `REACTION_EMOJIS`, so the collapsed reel is in palette order —
 * this is a membership list.
 */
export const QUICK_REACTION_EMOJIS: readonly ReactionEmoji[] = [
  '🚽', '🧻', '💩', '💨', '😌', '🤢', '🎉', '💯',
];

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

/**
 * Spoken names, for the same reason the flush set carries them: a reaction
 * button's only content is its glyph, so the glyph is its accessible name
 * unless something says otherwise.
 *
 * The `Record<ReactionEmoji, string>` annotation is load-bearing — it is what
 * makes an unnamed addition to either set a build failure here rather than an
 * unlabelled button in the reel.
 */
export const REACTION_EMOJI_LABELS: Record<ReactionEmoji, string> = {
  ...FLUSH_EMOJI_LABELS,
  '🎉': 'Party popper',
  '💯': 'Hundred points',
};
