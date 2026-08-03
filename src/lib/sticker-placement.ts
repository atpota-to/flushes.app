/**
 * Where a milestone sticker lands on a feed card, and how far it is tilted.
 *
 * A sticker should look stuck on by hand: overhanging an edge, a few degrees
 * off square, never twice in the same spot. The obvious way to get that is to
 * vary it by the row's position in the list, and it is wrong here for the same
 * reason the emoji wells stopped cycling by `nth-child` — see emoji-tone.ts,
 * which fought this out first. The home feed prepends live arrivals, so a
 * placement keyed to position would slide every sticker on screen into a
 * different corner each time somebody flushed. A thing that is stuck on does
 * not move because something appeared above it.
 *
 * `Math.random()` fails harder still: it would relocate the sticker on every
 * re-render, and the server's roll would not agree with the browser's, so
 * hydration would visibly reshuffle the page.
 *
 * Hashing the flush's own identity — pass the at:// URI, the same key the tone
 * is drawn from — gives scatter that holds still. The sticker sits where it
 * does because of which flush it is, and nothing above it can argue.
 *
 * One thing this does not have to worry about that the tones do. `milestoneFor`
 * is stingy: roughly one flush in a hundred earns a sticker at all, so two are
 * rarely on screen together and a clash between two identical placements is
 * rarer again. Where the wells had to accept visible repeats as the price of
 * scattering, here the price is close to never paid.
 *
 * The five slots, in the order the stylesheet reads them off `slot`:
 *
 *   0  above the card, towards the right
 *   1  above the card, towards the left
 *   2  below the card, towards the right
 *   3  below the card, towards the left
 *   4  above the card, centred
 *
 * Which edge each of those hangs off is the stylesheet's to say, and this list
 * is a description of what the three of them currently do rather than an
 * instruction to them. Slot 4 is the one that has moved: it was a mid-height
 * hang off the right edge everywhere, and a sticker is far wider than the
 * offset that takes it out of a card, so most of it lay over the card at the
 * height of the text. Every surface overhangs a horizontal edge with it now,
 * which needs no width a card does not already have — and the narrow-screen
 * escape this slot used to need went with it.
 */

export type StickerSlot = 0 | 1 | 2 | 3 | 4;

export interface StickerPlacement {
  /** Which of the five overhang positions; see the slot list above. */
  slot: StickerSlot;
  /** Degrees for `rotate()`. Between -6 and 4, usually small. */
  rotation: number;
}

/**
 * The slots as literals, so the modulo below arrives already narrowed to
 * `StickerSlot`. A cast would assert the same thing without demonstrating it,
 * and this doubles as the single place that knows how many slots exist.
 */
const SLOTS: readonly StickerSlot[] = [0, 1, 2, 3, 4];

/** Five placements; `slot` indexes them, so `data-*` attributes run 0..4. */
export const STICKER_SLOT_COUNT = SLOTS.length;

/**
 * The tilts on offer.
 *
 * A table rather than an arithmetic range because the shape of the spread is
 * the point: two degrees or so is the common case, five and six are the
 * occasional show-off, and dead straight comes up about one sticker in sixteen
 * — often enough to happen, seldom enough to read as one of the angles rather
 * than as a default that failed to apply. The run is asymmetric because the
 * design asked for -6 to +4; the average still lands close enough to square
 * that a page of stickers does not appear to lean.
 *
 * Sub-degree precision is left out on purpose. At sticker size one degree moves
 * a corner by a third of a pixel, so a finer table would only be finer in the
 * source.
 */
const ROTATIONS: readonly number[] = [
  -6, -5, -4, -3, -3, -2, -2, -1, 0, 1, 1, 2, 2, 3, 4, 4,
];

export function stickerPlacementFor(key: string): StickerPlacement {
  // FNV-1a, 32 bit — deliberately the same hash `toneFor` runs. A second hash
  // function over the same URIs would be a second thing to reason about for no
  // gain. It is copied rather than imported because emoji-tone.ts exports a
  // tone, not a word; if a third caller ever wants raw bits, this is the moment
  // to lift these lines into a shared `hash32` and have both call it.
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }

  // Avalanche (lowbias32), for the reason `toneFor` gives — FNV's low bits stay
  // close to a function of the trailing characters, and AT URIs by one author
  // are identical up to their rkey. Here it earns a second keep: afterwards
  // every output bit depends on the whole word, which is what allows the two
  // fields below to be read as independent draws instead of two views of the
  // same few characters.
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;

  // Slot and rotation come from disjoint halves of the word — bits 0-19 and
  // bits 20-31 — so the angle carries no information about the corner. Cut them
  // from one field and the pairing would eventually read as a rule: everything
  // above the card leaning left, everything below it leaning right.
  //
  // Masking with 0xfffff clears the sign bit and `>>>` is unsigned, so neither
  // index can arrive negative — which under JS's `%` would mean indexing off
  // the front of the array rather than wrapping to the end of it.
  return {
    slot: SLOTS[(h & 0xfffff) % SLOTS.length],
    rotation: ROTATIONS[(h >>> 20) % ROTATIONS.length],
  };
}
