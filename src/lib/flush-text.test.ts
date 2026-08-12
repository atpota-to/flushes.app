import { describe, expect, it } from 'vitest';

import {
  DISPLAY_LIMIT,
  authorName,
  flushBody,
  linkableHandle,
  shortenDid,
  truncateFlushText,
} from './flush-text';

describe('linkableHandle', () => {
  it('accepts an ordinary handle', () => {
    expect(linkableHandle('dame.is')).toBe('dame.is');
    expect(linkableHandle('someone.bsky.social')).toBe('someone.bsky.social');
  });

  it('strips a leading @ and surrounding space', () => {
    expect(linkableHandle('  @dame.is ')).toBe('dame.is');
  });

  it('rejects the three placeholders that used to reach /profile/', () => {
    // The literal the firehose worker writes for an unresolved author.
    expect(linkableHandle('unknown')).toBeNull();
    // A bare DID, which the feed's optimistic row used to fall back to.
    expect(linkableHandle('did:plc:e5cd12ab34cd56ef78')).toBeNull();
    // The abbreviated DID the feed route invented: three empty labels.
    expect(linkableHandle('e5cd12ab...')).toBeNull();
  });

  it('rejects a handle that failed bidirectional verification', () => {
    expect(linkableHandle('someone.invalid')).toBeNull();
    expect(linkableHandle('SOMEONE.INVALID')).toBeNull();
  });

  it('rejects absent, blank and non-string input', () => {
    expect(linkableHandle(null)).toBeNull();
    expect(linkableHandle(undefined)).toBeNull();
    expect(linkableHandle('')).toBeNull();
    expect(linkableHandle('   ')).toBeNull();
  });

  it('rejects anything that would change the shape of the URL', () => {
    expect(linkableHandle('a/b.com')).toBeNull();
    expect(linkableHandle('../../admin')).toBeNull();
    expect(linkableHandle('no-dot')).toBeNull();
  });
});

describe('shortenDid', () => {
  it('cuts a long DID and marks the cut', () => {
    expect(shortenDid('did:plc:e5cd12ab34cd56ef78zz')).toBe('did:plc:e5cd12ab34…');
  });

  it('leaves a short one alone', () => {
    expect(shortenDid('did:web:a.co')).toBe('did:web:a.co');
  });

  it('names the absence rather than printing nothing', () => {
    expect(shortenDid('')).toBe('unknown author');
    expect(shortenDid(null)).toBe('unknown author');
  });
});

describe('authorName', () => {
  it('prefers the handle', () => {
    expect(authorName('dame.is', 'did:plc:abc')).toBe('@dame.is');
  });

  it('falls back to the DID, unprefixed', () => {
    const name = authorName('unknown', 'did:plc:e5cd12ab34cd56ef78zz');
    expect(name).toBe('did:plc:e5cd12ab34…');
    expect(name.startsWith('@')).toBe(false);
  });
});

describe('flushBody', () => {
  it('drops the redundant "is" for a .is handle', () => {
    expect(flushBody('is flushing at work', 'dame.is')).toBe('flushing at work');
  });

  it('keeps it for everyone else', () => {
    expect(flushBody('is flushing at work', 'dame.bsky.social')).toBe('is flushing at work');
  });

  it('only drops a leading "is ", not an "is" inside a word', () => {
    expect(flushBody('island hopping', 'dame.is')).toBe('island hopping');
  });

  it('matches the "is" case-insensitively, as the feed always did', () => {
    expect(flushBody('IS FLUSHING', 'dame.is')).toBe('FLUSHING');
  });

  it('names the act when the record carries no text', () => {
    expect(flushBody('', 'dame.bsky.social')).toBe('is flushing');
    expect(flushBody('', 'dame.is')).toBe('flushing');
    expect(flushBody(null, null)).toBe('is flushing');
  });

  it('does not read a placeholder handle as a .is handle', () => {
    // `unknown` and a bare DID both fail `linkableHandle`, so neither can
    // accidentally satisfy an endsWith test.
    expect(flushBody('is flushing', 'unknown')).toBe('is flushing');
    expect(flushBody('is flushing', 'did:plc:whatever.is')).toBe('is flushing');
  });

  it('does not truncate — that is the caller\'s choice', () => {
    const long = 'is '.concat('x'.repeat(200));
    expect(flushBody(long, 'a.bsky.social')).toHaveLength(203);
  });
});

describe('truncateFlushText', () => {
  it('leaves text at the limit alone', () => {
    const exact = 'x'.repeat(DISPLAY_LIMIT);
    expect(truncateFlushText(exact)).toBe(exact);
  });

  it('ellipses one character past it', () => {
    const over = 'x'.repeat(DISPLAY_LIMIT + 1);
    expect(truncateFlushText(over)).toBe(`${'x'.repeat(DISPLAY_LIMIT)}...`);
  });

  it('counts code points, so it cannot split a surrogate pair', () => {
    // 61 toilets is 122 UTF-16 units. Slicing by units would cut the 61st in
    // half and print a lone replacement character.
    const emoji = '🚽'.repeat(DISPLAY_LIMIT + 1);
    const cut = truncateFlushText(emoji);
    expect(cut).toBe(`${'🚽'.repeat(DISPLAY_LIMIT)}...`);
    expect(cut).not.toContain('�');
    expect(Array.from(cut)).toHaveLength(DISPLAY_LIMIT + 3);
  });

  it('composes with flushBody the way a row does', () => {
    // The old feed and profile copies tested the raw text against 63 for the
    // .is branch and 60 otherwise, which is the same as testing the body
    // against 60 in both. This pins that equivalence.
    const raw = `is ${'x'.repeat(61)}`;
    expect(truncateFlushText(flushBody(raw, 'dame.is'))).toBe(`${'x'.repeat(60)}...`);
    const justUnder = `is ${'x'.repeat(60)}`;
    expect(truncateFlushText(flushBody(justUnder, 'dame.is'))).toBe('x'.repeat(60));
  });
});
