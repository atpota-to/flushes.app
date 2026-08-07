import { describe, expect, it } from 'vitest';
import {
  STICKER_SLOT_COUNT,
  secondStickerPlacementFor,
  stickerBand,
  stickerPlacementFor,
  type StickerSlot,
} from './sticker-placement';

/** Enough distinct keys to exercise every slot and to see the spread. */
const URIS = Array.from(
  { length: 400 },
  (_, i) => `at://did:plc:omyqslmybfah7a5shue7hnqz/im.flushing.right.now/3m7tujhvqp${i}`,
);

describe('stickerPlacementFor', () => {
  it('answers the same placement for the same flush, every time', () => {
    // The whole reason it is hashed from the URI rather than from a row index:
    // the feed prepends live arrivals, and a sticker that moved when somebody
    // else flushed would not read as stuck on.
    for (const uri of URIS.slice(0, 20)) {
      expect(stickerPlacementFor(uri)).toEqual(stickerPlacementFor(uri));
    }
  });

  it('stays inside the slots the stylesheet has offsets for', () => {
    for (const uri of URIS) {
      const { slot, rotation } = stickerPlacementFor(uri);
      expect(slot).toBeGreaterThanOrEqual(0);
      expect(slot).toBeLessThan(STICKER_SLOT_COUNT);
      expect(Number.isInteger(slot)).toBe(true);
      // ±3deg, not the -6..4 this used to allow. The feed's --sticker-reserve
      // is sized against the steepest angle in the table — a tilted label's
      // raised corner is what reaches furthest onto the card — so widening this
      // range again means deepening that padding to match.
      expect(rotation).toBeGreaterThanOrEqual(-3);
      expect(rotation).toBeLessThanOrEqual(3);
    }
  });

  it('uses all five slots', () => {
    const seen = new Set(URIS.map((uri) => stickerPlacementFor(uri).slot));
    expect(seen.size).toBe(STICKER_SLOT_COUNT);
  });
});

describe('secondStickerPlacementFor', () => {
  it('always lands on the opposite edge from the first', () => {
    // The invariant the donor sticker rests on. Avoiding the identical slot is
    // not enough: slots 0, 1 and 4 are all above the card and a ~110px label
    // spans the gap between them, so two "top" stickers overlap even when their
    // slots differ.
    for (const uri of URIS) {
      const first = stickerPlacementFor(uri);
      const second = secondStickerPlacementFor(uri, first);
      expect(stickerBand(second.slot)).not.toBe(stickerBand(first.slot));
    }
  });

  it('uses the whole of whichever band it is given', () => {
    const belowFirst = new Set<StickerSlot>();
    const aboveFirst = new Set<StickerSlot>();

    for (const uri of URIS) {
      const first = stickerPlacementFor(uri);
      const second = secondStickerPlacementFor(uri, first);
      (stickerBand(first.slot) === 'top' ? belowFirst : aboveFirst).add(second.slot);
    }

    expect([...belowFirst].sort()).toEqual([2, 3]);
    expect([...aboveFirst].sort()).toEqual([0, 1, 4]);
  });

  it('scatters over all five slots when there is no first sticker', () => {
    // The common case by far: most donors' flushes are not also a milestone.
    const seen = new Set(URIS.map((uri) => secondStickerPlacementFor(uri, null).slot));
    expect(seen.size).toBe(STICKER_SLOT_COUNT);
  });

  it('is a different draw from the first sticker on the same key', () => {
    // Without the prefix on the key the two would be one hash read twice, and
    // every card with two stickers would pair the same corners and the same
    // angles.
    const rotations = URIS.filter(
      (uri) =>
        secondStickerPlacementFor(uri, null).rotation === stickerPlacementFor(uri).rotation,
    );
    // Sixteen rotations, so agreeing on about a sixteenth of them is what
    // independence looks like; agreeing on all of them is what sharing a hash
    // looks like.
    expect(rotations.length).toBeLessThan(URIS.length / 4);
  });

  it('answers the same placement for the same flush, every time', () => {
    for (const uri of URIS.slice(0, 20)) {
      const first = stickerPlacementFor(uri);
      expect(secondStickerPlacementFor(uri, first)).toEqual(
        secondStickerPlacementFor(uri, first),
      );
    }
  });
});
