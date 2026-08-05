import { afterEach, describe, expect, it, vi } from 'vitest';
import { FLUSH_EMOJIS, isAllowedEmoji, randomFlushEmoji } from './flush-emoji';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Force a specific draw, so the mapping from roll to emoji can be pinned down. */
const rolling = (value: number) => vi.spyOn(Math, 'random').mockReturnValue(value);

describe('randomFlushEmoji', () => {
  it('only ever returns an emoji the writer accepts', () => {
    // The composer posts whatever this hands it and the write path validates
    // against the same list, so an off-by-one at either end of the range is a
    // rejected flush rather than an odd-looking one.
    for (let i = 0; i < 500; i++) {
      expect(isAllowedEmoji(randomFlushEmoji())).toBe(true);
    }
  });

  it('stays in range at both ends of the roll', () => {
    // Math.random() is [0, 1), so the last emoji is reachable only from a value
    // arbitrarily close to 1 — the case a `Math.round` here would send off the
    // end of the array.
    expect(rolling(0) && randomFlushEmoji()).toBe(FLUSH_EMOJIS[0]);
    expect(rolling(0.999999) && randomFlushEmoji()).toBe(
      FLUSH_EMOJIS[FLUSH_EMOJIS.length - 1],
    );
  });

  it('can reach every emoji on the dial', () => {
    // The point of the function: nothing in the palette is unreachable, so usage
    // has somewhere to spread to.
    const seen = new Set<string>();
    for (let i = 0; i < FLUSH_EMOJIS.length; i++) {
      rolling((i + 0.5) / FLUSH_EMOJIS.length);
      seen.add(randomFlushEmoji());
    }

    expect(seen.size).toBe(FLUSH_EMOJIS.length);
  });
});
