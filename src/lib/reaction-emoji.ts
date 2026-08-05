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
 * So the palette is `FLUSH_EMOJIS` — not a copy of it, the array itself, which
 * is what keeps them from drifting apart again. Reacting and flushing now offer
 * exactly the same glyphs, and a fifty-fourth flush emoji is a fifty-fourth
 * reaction with no second edit, including the spoken name every picker button
 * needs.
 *
 * ## Two sets, because there are two questions
 *
 * `REACTION_EMOJIS` answers "what may somebody pick", and `RENDERABLE_REACTION_
 * EMOJIS` answers "what may somebody's existing record be drawn as". Those were
 * one list until 🎉 and 💯 were retired from the picker, and collapsing them
 * again is the thing this file most needs to not do: narrowing a *read* filter
 * does not merely retire a glyph, it hides every record already written with
 * one. See `RETIRED_REACTION_EMOJIS`.
 *
 * As with the flush set, the offered list is also the write-time validation
 * allowlist. Records arriving from other people's PDSes are untrusted: anyone
 * can put any string in an `im.flushing.reaction`, so read paths filter through
 * `isAllowedReactionEmoji` before rendering.
 */

import { FLUSH_EMOJIS, FLUSH_EMOJI_LABELS, type FlushEmoji } from './flush-emoji';

/**
 * Retired from the picker, still drawn on sight.
 *
 * These two were in the old eight and never in the flush palette, which left
 * reacting with a set two glyphs wider than flushing for no reason anybody
 * could see in the UI. They are gone from every surface that offers a choice —
 * the reel, the dial, the settings grid — so the two palettes now match.
 *
 * They are *not* gone from `isAllowedReactionEmoji`, and that is the whole
 * point of the split above. Widening an allowlist is additive and narrowing one
 * is not: this predicate is a read filter as much as a write one, so dropping
 * these entirely would hide every 🎉 and 💯 already written into somebody's
 * repo and leave a viewer holding one with no button to press to take it back.
 * That is the worst version of this change rather than the cheapest, because
 * these two spent most of the app's life as a quarter of the quick reel — they
 * are likely to be among the most-used reactions in existence, not a long tail.
 *
 * So they render, they count, they can be taken back, and they cannot be
 * chosen again. The list shrinks to nothing on its own as those records are
 * withdrawn; it is not something to go and delete.
 */
const RETIRED_REACTION_EMOJIS = ['🎉', '💯'] as const;

/**
 * What a reaction picker may offer: the flush palette, exactly.
 *
 * Not a copy — the same array, so the two sets cannot drift.
 */
export const REACTION_EMOJIS: readonly FlushEmoji[] = FLUSH_EMOJIS;

/** What a stored reaction may be drawn as: everything offered, plus the two
 *  retired glyphs that existing records still carry. */
export const RENDERABLE_REACTION_EMOJIS = [
  ...FLUSH_EMOJIS,
  ...RETIRED_REACTION_EMOJIS,
] as const;

/**
 * A reaction glyph that may appear on screen.
 *
 * Deliberately the *renderable* union rather than the offered one. Typing this
 * as `FlushEmoji` would compile — every picker hands back a flush emoji now —
 * but it would make `toReactionEmoji('🎉')` fall through to its default and
 * stamp a stranger's party popper as a toilet, which is a worse failure than
 * hiding it would have been.
 */
export type ReactionEmoji = (typeof RENDERABLE_REACTION_EMOJIS)[number];

/**
 * What the picker shows before anyone asks for more.
 *
 * Eight, as it has always been, and eight is a layout number: it is what a row
 * of 44px buttons holds on a phone. 🎉 and 💯 held two of these slots until
 * they were retired, and the slots are refilled from the palette rather than
 * left short — 😳 because a flushed face is the obvious reaction on this of all
 * apps, 🫡 because acknowledgement is the thing 💯 was mostly being used for.
 *
 * Order here is not honoured directly — the picker filters `REACTION_EMOJIS`,
 * so the collapsed reel is in palette order — this is a membership list.
 */
export const QUICK_REACTION_EMOJIS: readonly ReactionEmoji[] = [
  '🚽', '🧻', '💩', '💨', '😌', '🤢', '😳', '🫡',
];

/** The reaction used when none was chosen, or when a stored one isn't recognised. */
export const DEFAULT_REACTION_EMOJI: ReactionEmoji = '🚽';

const OFFERED_SET: ReadonlySet<string> = new Set(REACTION_EMOJIS);
const RENDERABLE_SET: ReadonlySet<string> = new Set(RENDERABLE_REACTION_EMOJIS);

/**
 * May this glyph be drawn?
 *
 * The read filter, and the permissive one of the pair. Every route and every
 * component that renders somebody else's stored reaction asks this.
 */
export function isAllowedReactionEmoji(emoji: string): boolean {
  return RENDERABLE_SET.has(emoji);
}

/**
 * May this glyph be chosen?
 *
 * The write filter, and the narrow one. A picker asks this; a renderer must
 * not, or it will drop the records the split above exists to keep visible.
 */
export function isOfferedReactionEmoji(emoji: string): boolean {
  return OFFERED_SET.has(emoji);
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
 * Keyed on the renderable set rather than the offered one, because a retired
 * glyph still reaches a button — the one its holder presses to take it back —
 * and that button needs a name like any other.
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
