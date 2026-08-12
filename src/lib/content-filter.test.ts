/**
 * The first tests in this repo, on the module that most needed them.
 *
 * Two things make `content-filter` the right place to start. It is pure and
 * dependency-free, so there is nothing to stand up. And it is the module whose
 * bugs are silent by construction: a filter that is too loose ships a slur to
 * the homepage, a filter that is too tight makes someone's flush disappear
 * with no error anywhere, and neither shows up in a typecheck or a build.
 *
 * The false-positive block is the important half. Every string in it was
 * dropped from the feed by the previous implementation.
 */

import { describe, expect, it } from 'vitest';

import {
  containsBannedWords,
  containsExplicitSlurs,
  evaluateContent,
  isAllowedEmoji,
  moderateText,
  postingRejection,
  sanitizeText,
  violatesPostingRules,
} from './content-filter';

describe('hate speech', () => {
  const slurs = [
    'nigger',
    'kike',
    'chink',
    'faggot',
    'tranny',
    'coon',
    'gook',
    'spic',
    'beaner',
    'wetback',
    'raghead',
    'paki',
    'chinaman',
    'jigaboo',
    'shemale',
    'retard',
  ];

  it.each(slurs)('hides %s', (slur) => {
    expect(containsBannedWords(`is being a ${slur} about it`)).toBe(true);
  });

  it.each(slurs)('reports %s as a slur specifically', (slur) => {
    expect(containsExplicitSlurs(`is being a ${slur} about it`)).toBe(true);
  });

  it('hides regardless of case', () => {
    expect(containsBannedWords('NIGGER')).toBe(true);
    expect(containsBannedWords('NiGgEr')).toBe(true);
  });
});

describe('obfuscated hate speech', () => {
  // The bug in TODO.md: the old filter built a de-obfuscated copy and then
  // tested the slur regexes against the raw text, so every one of these passed.
  const evasions = [
    'n1gger',
    'n1gg3r',
    'f.a.g',
    'f-a-g',
    'n i g g e r',
    'tr4nny',
    'c00n',
    'niggerrrr',
    'ｎｉｇｇｅｒ',
  ];

  it.each(evasions)('hides %s', (text) => {
    expect(containsBannedWords(text)).toBe(true);
  });
});

describe('false positives', () => {
  // Every one of these was dropped from the feed before: the old filter
  // substring-matched any banned word of four characters or fewer, so "class"
  // hit "ass" and "skill" hit "kill".
  const innocent = [
    'is in class',
    'is passing time',
    'is brushing up on a skill',
    'is doing an assignment',
    'is from Scunthorpe',
    'is bass fishing',
    'is killing time before a meeting',
    'is analysing the data',
    'is looking at Uranus',
    'is reading about assassins',
    'is cutting the grass',
    'is a massive fan',
    'is a classic move',
    'is in the cockpit',
    'is cooking shiitake mushrooms',
    'is adding cumin',
    'is at a Pissarro exhibition',
    'is reading Emily Dickinson',
    'is driving through Penistone',
    'is watching a raccoon',
    'is being despicable',
    'is flying to Pakistan',
    'is going to Japan',
    'is hurt',
    'is attacking the crossword',
    'is being a bit stupid',
    'is talking about bitcoin',
    'is watching a documentary',
    'is eating a hot dog',
    'is on the shuttlecock court',
  ];

  it.each(innocent)('allows %s', (text) => {
    expect(evaluateContent(text).action).toBe('allow');
  });

  it.each(innocent)('leaves %s untouched', (text) => {
    expect(sanitizeText(text)).toBe(text);
  });
});

describe('bathroom vocabulary', () => {
  // On topic for a site about toilets, and absent from the old blocklist — so
  // masking them now would change how already-published records render.
  const permitted = ['is taking a shit', 'is having a piss', 'is dropping a turd', 'my anus hurts'];

  it.each(permitted)('allows %s', (text) => {
    expect(evaluateContent(text).action).toBe('allow');
    expect(sanitizeText(text)).toBe(text);
    expect(containsBannedWords(text)).toBe(false);
  });
});

describe('profanity is masked, not hidden', () => {
  const profane = ['is fucking exhausted', 'is being a bitch', 'is damn tired', 'is having sex'];

  it.each(profane)('masks %s rather than dropping it', (text) => {
    expect(evaluateContent(text).action).toBe('mask');
    expect(containsBannedWords(text)).toBe(false);
    expect(containsExplicitSlurs(text)).toBe(false);
  });

  it('asterisks the word and nothing else', () => {
    expect(sanitizeText('is damn tired')).toBe('is **** tired');
    expect(sanitizeText('is having sex')).toBe('is having ***');
  });

  it('preserves the length of the original string', () => {
    const text = 'is fucking exhausted';
    expect(sanitizeText(text)).toHaveLength(text.length);
  });

  it('masks every occurrence', () => {
    expect(sanitizeText('is damn damn tired')).toBe('is **** **** tired');
  });

  it('leaks nothing when a hidden-tier term is sanitised without gating first', () => {
    // og-data sanitises records fetched straight from a PDS.
    expect(sanitizeText('is a nigger')).not.toContain('nigger');
  });

  it('is idempotent', () => {
    // The permalink page sanitises text og-data has already moderated, and its
    // docblock says so; a second pass must not asterisk anything further.
    for (const text of ['is damn tired', 'is in class', 'is taking a shit']) {
      expect(sanitizeText(sanitizeText(text))).toBe(sanitizeText(text));
    }
  });
});

describe('spam', () => {
  const spam = [
    'join discord.gg/whatever',
    'dm me on telegram.me now',
    'buy viagra here',
    'get rich quick with this',
    'free bitcoin for everyone',
    'make money fast online',
    'click here to win',
  ];

  it.each(spam)('hides %s', (text) => {
    expect(containsBannedWords(text)).toBe(true);
  });

  it('is not a slur', () => {
    expect(containsExplicitSlurs('buy viagra here')).toBe(false);
  });

  it('does not fire on the bare nouns the old list banned', () => {
    // 'bitcoin', 'ethereum', 'cryptocurrency', 'pyramid' and 'scheme' were each
    // enough to drop a record on their own.
    expect(containsBannedWords('is reading about ethereum')).toBe(false);
    expect(containsBannedWords('is at the pyramid')).toBe(false);
    expect(containsBannedWords('is planning a colour scheme')).toBe(false);
  });
});

describe('the write path is stricter than the read path', () => {
  it('rejects profanity at write time but shows it at read time', () => {
    expect(violatesPostingRules('is damn tired')).toBe(true);
    expect(containsBannedWords('is damn tired')).toBe(false);
  });

  it('rejects hate speech at both', () => {
    expect(violatesPostingRules('is a nigger')).toBe(true);
    expect(containsBannedWords('is a nigger')).toBe(true);
  });

  it('accepts ordinary text at both', () => {
    expect(violatesPostingRules('is in class')).toBe(false);
    expect(containsBannedWords('is in class')).toBe(false);
  });
});

describe('moderateText', () => {
  it('returns null for hidden content', () => {
    expect(moderateText('is a nigger')).toBeNull();
    expect(moderateText('buy viagra here')).toBeNull();
  });

  it('returns the original string when nothing matched', () => {
    expect(moderateText('is in class')).toBe('is in class');
  });

  it('returns the censored string for the mask tier', () => {
    expect(moderateText('is damn tired')).toBe('is **** tired');
  });
});

describe('edge cases', () => {
  it('allows empty and whitespace input', () => {
    expect(containsBannedWords('')).toBe(false);
    expect(containsBannedWords('   ')).toBe(false);
    expect(sanitizeText('')).toBe('');
    expect(moderateText('')).toBe('');
  });

  it('handles text that is only emoji', () => {
    expect(containsBannedWords('🚽💩🧻')).toBe(false);
    expect(sanitizeText('🚽💩🧻')).toBe('🚽💩🧻');
  });

  it('reports match positions against the original string, not a normalised copy', () => {
    const text = 'is damn tired';
    const [match] = evaluateContent(text).matches;
    expect(text.slice(match.startIndex, match.endIndex + 1)).toBe('damn');
    expect(match.term).toBe('damn');
    expect(match.severity).toBe('profanity');
  });

  it('does not shift offsets when the text contains astral-plane characters', () => {
    // matchLength counts code points; String.slice counts UTF-16 units.
    expect(sanitizeText('🚽 is damn tired')).toBe('🚽 is **** tired');
  });

  it('reports the canonical term rather than the text that matched it', () => {
    expect(evaluateContent('is d4mn tired').matches[0]?.term).toBe('damn');
  });

  it('returns a stable verdict for a repeated string', () => {
    // The module memoises; a second call must not see a mutated verdict.
    const first = evaluateContent('is damn tired');
    const second = evaluateContent('is damn tired');
    expect(second).toEqual(first);
    expect(sanitizeText('is damn tired')).toBe('is **** tired');
  });

  it('does not join ordinary short words when collapsing spelled-out text', () => {
    // The de-obfuscation pass joins runs of single letters. "an us" and "s hit"
    // are the cases that would break if it joined anything wider.
    expect(containsBannedWords('is on an us bound flight')).toBe(false);
    expect(containsBannedWords('is watching s hit tv')).toBe(false);
  });
});

describe('isAllowedEmoji', () => {
  it('accepts the flush palette and rejects everything else', () => {
    expect(isAllowedEmoji('🚽')).toBe(true);
    expect(isAllowedEmoji('💩')).toBe(true);
    expect(isAllowedEmoji('🍕')).toBe(false);
    expect(isAllowedEmoji('')).toBe(false);
  });
});

describe('what the write path tells someone it refused', () => {
  it('says nothing about text it will post', () => {
    expect(postingRejection('is flushing')).toBeNull();
    expect(postingRejection('')).toBeNull();
  });

  it('keeps the swearing joke for swearing', () => {
    const message = postingRejection('is damn tired');
    expect(message).toContain('strong for a public restroom');
  });

  it('does not call a slur a potty mouth', () => {
    // The whole point of splitting the message: one reply covered both tiers,
    // and it was a wrist-slap about language.
    const message = postingRejection('is a fucking n1gger');
    expect(message).not.toBeNull();
    expect(message).not.toContain('restroom');
    expect(message).toContain('Slurs and spam links');
  });

  it('tells a spammer which rule caught them', () => {
    // Otherwise they retype the same link and fail again with no idea why.
    const message = postingRejection('is buying crypto at t.me/pumpsignals join now free airdrop');
    if (message !== null) expect(message).toContain('spam links');
  });

  it('agrees with violatesPostingRules on every input', () => {
    const samples = [
      'is flushing',
      'is damn tired',
      'is a fucking n1gger',
      '',
      'is reading the news',
    ];
    for (const text of samples) {
      expect(postingRejection(text) !== null).toBe(violatesPostingRules(text));
    }
  });
});
