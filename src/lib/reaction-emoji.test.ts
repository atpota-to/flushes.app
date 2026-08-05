import { describe, expect, it } from 'vitest';
import { FLUSH_EMOJIS } from './flush-emoji';
import {
  DEFAULT_REACTION_EMOJI,
  QUICK_REACTION_EMOJIS,
  REACTION_EMOJIS,
  REACTION_EMOJI_LABELS,
  RENDERABLE_REACTION_EMOJIS,
  isAllowedReactionEmoji,
  isOfferedReactionEmoji,
  toReactionEmoji,
} from './reaction-emoji';

/** The two that were offered until they were retired from every picker. */
const RETIRED = ['🎉', '💯'];

describe('the two sets', () => {
  it('offers exactly the flush palette, no more and no less', () => {
    // The whole point of the retirement: reacting and flushing draw on one set,
    // so nothing appears in a reaction picker that a composer would not offer.
    expect([...REACTION_EMOJIS]).toEqual([...FLUSH_EMOJIS]);
  });

  it('renders the palette plus the retired two', () => {
    expect([...RENDERABLE_REACTION_EMOJIS]).toEqual([...FLUSH_EMOJIS, ...RETIRED]);
  });

  it('holds no duplicates in either', () => {
    expect(new Set(REACTION_EMOJIS).size).toBe(REACTION_EMOJIS.length);
    expect(new Set(RENDERABLE_REACTION_EMOJIS).size).toBe(RENDERABLE_REACTION_EMOJIS.length);
  });
});

describe('the retired glyphs', () => {
  it('cannot be chosen', () => {
    // A picker asks this. If it ever answers true again, the retirement has
    // been undone and new records will start carrying these.
    for (const emoji of RETIRED) expect(isOfferedReactionEmoji(emoji)).toBe(false);
  });

  it('can still be drawn', () => {
    // A renderer asks this. If it ever answers false, every reaction already
    // written with one of these disappears from the app — from the counts, from
    // the drawer, and from the button its author would press to take it back.
    for (const emoji of RETIRED) expect(isAllowedReactionEmoji(emoji)).toBe(true);
  });

  it('survives narrowing rather than being restamped as a toilet', () => {
    // The failure this guards is worse than hiding: `toReactionEmoji` falls
    // back to 🚽, so a retired glyph that failed the read filter would be
    // relabelled as somebody else's reaction rather than dropped.
    for (const emoji of RETIRED) expect(toReactionEmoji(emoji)).toBe(emoji);
  });

  it('still has a spoken name, because it still reaches a button', () => {
    expect(REACTION_EMOJI_LABELS['🎉']).toBe('Party popper');
    expect(REACTION_EMOJI_LABELS['💯']).toBe('Hundred points');
  });

  it('is kept out of the quick reel', () => {
    for (const emoji of RETIRED) expect(QUICK_REACTION_EMOJIS).not.toContain(emoji);
  });
});

describe('the offered set', () => {
  it('accepts every flush emoji, on both predicates', () => {
    for (const emoji of FLUSH_EMOJIS) {
      expect(isOfferedReactionEmoji(emoji)).toBe(true);
      expect(isAllowedReactionEmoji(emoji)).toBe(true);
    }
  });

  it('rejects anything outside both sets', () => {
    // Anyone can put any string in an im.flushing.reaction.
    for (const junk of ['🍕', '', 'not an emoji', '🚽🚽']) {
      expect(isOfferedReactionEmoji(junk)).toBe(false);
      expect(isAllowedReactionEmoji(junk)).toBe(false);
      expect(toReactionEmoji(junk)).toBe(DEFAULT_REACTION_EMOJI);
    }
  });

  it('narrows non-strings to the default', () => {
    for (const junk of [null, undefined, 42, {}, []]) {
      expect(toReactionEmoji(junk)).toBe(DEFAULT_REACTION_EMOJI);
    }
  });
});

describe('the quick reel', () => {
  it('still holds eight, which is a layout number', () => {
    // It is what a row of 44px buttons fits on a phone. Retiring two without
    // refilling would have quietly shrunk the reel to six.
    expect(QUICK_REACTION_EMOJIS).toHaveLength(8);
  });

  it('draws only from what can be offered', () => {
    for (const emoji of QUICK_REACTION_EMOJIS) {
      expect(isOfferedReactionEmoji(emoji)).toBe(true);
    }
  });

  it('opens on something the picker can start at', () => {
    expect(isOfferedReactionEmoji(DEFAULT_REACTION_EMOJI)).toBe(true);
  });
});

describe('labels', () => {
  it('names every renderable glyph', () => {
    // An unnamed button announces itself as whatever the reader's emoji
    // dictionary happens to say.
    for (const emoji of RENDERABLE_REACTION_EMOJIS) {
      expect(REACTION_EMOJI_LABELS[emoji]).toBeTruthy();
    }
  });
});
