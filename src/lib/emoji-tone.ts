/**
 * Which of the six emoji-well fills a row wears.
 *
 * The fills used to cycle by position — `nth-child(6n + k)` in each feed's
 * stylesheet. Two things were wrong with that. It reads as a pattern: six rows
 * in, the eye has the sequence, and every screen after that looks like the same
 * six rows repainted. And the home feed prepends live flushes, so each arrival
 * shifted the column by one and silently re-coloured every row beneath it.
 *
 * Hashing the row's own identity fixes both. The order looks scattered because
 * it is, and a flush keeps its colour for as long as it is on screen — arrivals
 * above it change nothing.
 *
 * The trade is that a scatter sometimes repeats: about one neighbouring pair in
 * six shares a fill, and a run of three turns up roughly once in thirty rows.
 * That is what random looks like — the old scheme's guarantee that no two
 * neighbours ever matched is exactly what made it legible as a cycle.
 */

/** Three shades of sky and three of coral; see --em-a-* / --em-b-*. */
export const TONE_COUNT = 6;

export function toneFor(key: string): number {
  // FNV-1a, 32 bit.
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }

  // FNV leaves its low bits under-mixed — they stay mostly a function of the
  // last code unit. That matters here: AT URIs are identical but for a trailing
  // rkey, and the emoji keys are one or two code units long. `% TONE_COUNT`
  // reads precisely those bits, so finish with an avalanche (lowbias32) to
  // spread the whole word downwards first.
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;

  // Unsigned before the modulo: Math.imul yields a signed int32 and JS's `%`
  // keeps the sign of the dividend, which would index a tone that isn't there.
  return (h >>> 0) % TONE_COUNT;
}
