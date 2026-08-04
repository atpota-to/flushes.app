import { describe, expect, it } from 'vitest';
import { TRANS_FLAG } from './fundraiser';

/**
 * The trans flag is the one string in this repo that cannot be checked by
 * reading it.
 *
 * It renders as a single glyph and is five codepoints, three of which are
 * invisible: a variation selector, a zero-width joiner, another variation
 * selector. Editors, terminals, copy-paste between apps and "helpful"
 * normalisation passes all drop those silently, and every way of losing one
 * leaves a string that still looks plausible in a diff. Dropping the joiner
 * renders 🏳 ⚧ as two separate glyphs on a button asking for money for trans
 * youth, which is the failure worth a test.
 *
 * So this asserts the sequence by codepoint rather than against another
 * literal — comparing one literal to another would pass happily if both were
 * corrupted by the same paste.
 */
describe('TRANS_FLAG', () => {
  it('is the five codepoints of the transgender flag ZWJ sequence', () => {
    expect([...TRANS_FLAG].map((c) => c.codePointAt(0))).toEqual([
      0x1f3f3, // WAVING WHITE FLAG
      0xfe0f, // VARIATION SELECTOR-16, the one that makes it emoji rather than text
      0x200d, // ZERO WIDTH JOINER
      0x26a7, // MALE WITH STROKE AND MALE AND FEMALE SIGN, the transgender symbol
      0xfe0f, // VARIATION SELECTOR-16 again, for the symbol
    ]);
  });

  it('is one grapheme, so a button label cannot be split across two glyphs', () => {
    const graphemes = [...new Intl.Segmenter('en').segment(TRANS_FLAG)];
    expect(graphemes).toHaveLength(1);
  });
});
