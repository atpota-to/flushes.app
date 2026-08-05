import { describe, expect, it } from 'vitest';
import {
  byNewestFirst,
  donorHref,
  donorMoreLabel,
  donorName,
  isDid,
  isHandle,
  parseDonorDids,
  parseDonorList,
  parseDonorRecord,
  shuffled,
} from './donors';

/**
 * These records decide whose posts wear a sticker saying they gave money to a
 * charity, so the interesting cases are all the ones where a field is *nearly*
 * right. A record dropped in error costs somebody a badge; a record believed in
 * error credits the wrong person, in public, with a donation they did not make.
 */
describe('parseDonorRecord', () => {
  const good = {
    $type: 'im.flushing.donor',
    subject: 'did:plc:vc7f4oafdgxsihk4cry2xpze',
    handle: 'jcsalterego.bsky.social',
    createdAt: '2026-08-05T05:26:31.118Z',
  };

  it('reads a well-formed record', () => {
    expect(parseDonorRecord(good)).toEqual({
      subject: 'did:plc:vc7f4oafdgxsihk4cry2xpze',
      handle: 'jcsalterego.bsky.social',
      createdAt: '2026-08-05T05:26:31.118Z',
    });
  });

  it('keeps the record when only the handle is unusable', () => {
    // The handle is a label and the DID is the record. Dropping the whole thing
    // over a stale or malformed label would lose a verification that still
    // names exactly one account.
    expect(parseDonorRecord({ ...good, handle: 'not a handle' })).toEqual({
      subject: good.subject,
      createdAt: good.createdAt,
    });
    expect(parseDonorRecord({ ...good, handle: 42 })).not.toHaveProperty('handle');
    expect(parseDonorRecord({ ...good, handle: undefined })).toEqual({
      subject: good.subject,
      createdAt: good.createdAt,
    });
  });

  it('drops a record whose subject is not a DID', () => {
    // Including the shape somebody would reach for first: the handle. A record
    // keyed by handle would follow the name to whoever holds it next.
    expect(parseDonorRecord({ ...good, subject: 'jcsalterego.bsky.social' })).toBeNull();
    expect(parseDonorRecord({ ...good, subject: '' })).toBeNull();
    expect(parseDonorRecord({ ...good, subject: 'did:plc:' })).toBeNull();
    expect(parseDonorRecord({ ...good, subject: null })).toBeNull();
    expect(parseDonorRecord({ ...good, subject: { did: good.subject } })).toBeNull();
  });

  it('drops a record with no readable timestamp', () => {
    expect(parseDonorRecord({ ...good, createdAt: 'whenever' })).toBeNull();
    expect(parseDonorRecord({ ...good, createdAt: 0 })).toBeNull();
    expect(parseDonorRecord({ subject: good.subject })).toBeNull();
  });

  it('drops anything that is not a record body', () => {
    expect(parseDonorRecord(null)).toBeNull();
    expect(parseDonorRecord(undefined)).toBeNull();
    expect(parseDonorRecord('did:plc:vc7f4oafdgxsihk4cry2xpze')).toBeNull();
    expect(parseDonorRecord([good])).toBeNull();
  });
});

describe('isDid', () => {
  it('accepts the two methods atproto uses', () => {
    expect(isDid('did:plc:omyqslmybfah7a5shue7hnqz')).toBe(true);
    expect(isDid('did:web:flushes.app')).toBe(true);
  });

  it('refuses anything that is not one', () => {
    expect(isDid('at://did:plc:abc/im.flushing.donor/3l')).toBe(false);
    expect(isDid('DID:PLC:abc')).toBe(false); // the method is lowercase per spec
    expect(isDid('did:plc')).toBe(false);
    expect(isDid('')).toBe(false);
    expect(isDid(null)).toBe(false);
  });
});

describe('isHandle', () => {
  it('accepts a domain name and refuses half of one', () => {
    expect(isHandle('dame.is')).toBe(true);
    expect(isHandle('alice.bsky.social')).toBe(true);
    // No dot is not a handle anybody can own, it is a fragment of one.
    expect(isHandle('alice')).toBe(false);
    expect(isHandle('@alice.bsky.social')).toBe(false);
    expect(isHandle('alice .bsky.social')).toBe(false);
  });
});

describe('parseDonorDids', () => {
  it('reads the route body into a set', () => {
    const dids = parseDonorDids({ dids: ['did:plc:aaa', 'did:web:flushes.app'] });
    expect(dids.has('did:plc:aaa')).toBe(true);
    expect(dids.has('did:web:flushes.app')).toBe(true);
    expect(dids.size).toBe(2);
  });

  it('drops the bad entries rather than the list', () => {
    // A body from an older deployment, or one entry that arrived malformed:
    // one unreadable DID should cost one badge, not everybody's.
    const dids = parseDonorDids({ dids: ['did:plc:aaa', '', 7, null, 'nope'] });
    expect([...dids]).toEqual(['did:plc:aaa']);
  });

  it('answers empty for a body of the wrong shape', () => {
    expect(parseDonorDids({ dids: 'did:plc:aaa' }).size).toBe(0);
    expect(parseDonorDids({}).size).toBe(0);
    expect(parseDonorDids(null).size).toBe(0);
    expect(parseDonorDids('did:plc:aaa').size).toBe(0);
  });
});

describe('parseDonorList', () => {
  it('reads the display half of the route body', () => {
    expect(
      parseDonorList({
        donors: [
          {
            did: 'did:plc:aaa',
            handle: 'dame.is',
            displayName: 'dame',
            avatar: 'https://cdn.bsky.app/img/avatar/plain/did:plc:aaa/bafy',
          },
        ],
      }),
    ).toEqual([
      {
        did: 'did:plc:aaa',
        handle: 'dame.is',
        displayName: 'dame',
        avatar: 'https://cdn.bsky.app/img/avatar/plain/did:plc:aaa/bafy',
      },
    ]);
  });

  it('keeps a donor whose profile lookup produced nothing', () => {
    // The AppView not answering costs an avatar, never a place in the list.
    expect(parseDonorList({ donors: [{ did: 'did:plc:aaa' }] })).toEqual([
      { did: 'did:plc:aaa' },
    ]);
  });

  it('refuses an avatar that is not https', () => {
    // This string goes straight into an <img src>, and it has crossed a cache
    // and a network since the route checked it.
    for (const avatar of [
      'javascript:alert(1)',
      'data:image/svg+xml,<svg onload="alert(1)"/>',
      'http://cdn.bsky.app/img/avatar/plain/did:plc:aaa/bafy',
      '//cdn.bsky.app/img',
      42,
    ]) {
      expect(parseDonorList({ donors: [{ did: 'did:plc:aaa', avatar }] })).toEqual([
        { did: 'did:plc:aaa' },
      ]);
    }
  });

  it('drops an entry with no usable DID, and keeps the rest', () => {
    expect(
      parseDonorList({
        donors: [{ did: 'not-a-did' }, null, 'did:plc:aaa', { did: 'did:plc:bbb' }],
      }),
    ).toEqual([{ did: 'did:plc:bbb' }]);
  });

  it('answers empty for a body of the wrong shape', () => {
    // Including the one that is not hypothetical: a response cached before the
    // thank-you surfaces existed carries `dids` and no `donors` at all.
    expect(parseDonorList({ dids: ['did:plc:aaa'] })).toEqual([]);
    expect(parseDonorList({ donors: {} })).toEqual([]);
    expect(parseDonorList(null)).toEqual([]);
  });
});

describe('donorName', () => {
  it('prefers the name a person chose for themselves', () => {
    expect(donorName({ did: 'did:plc:aaa', handle: 'dame.is', displayName: 'dame' })).toBe(
      'dame',
    );
  });

  it('falls back to the handle, and then to a truncated DID', () => {
    expect(donorName({ did: 'did:plc:aaa', handle: 'dame.is' })).toBe('@dame.is');
    // Never an empty string: a chip with no text in it is a mystery rather than
    // a thank you.
    expect(donorName({ did: 'did:plc:omyqslmybfah7a5shue7hnqz' })).toBe('omyqslmy…');
    expect(donorName({ did: 'did:web:flushes.app' })).toBe('did:web:…');
  });
});

describe('donorHref', () => {
  it('links to the profile when there is a handle to link to', () => {
    expect(donorHref({ did: 'did:plc:aaa', handle: 'dame.is' })).toBe('/profile/dame.is');
  });

  it('answers null when there is nowhere to send anybody', () => {
    expect(donorHref({ did: 'did:plc:aaa' })).toBeNull();
  });
});

describe('shuffled', () => {
  const six = ['a', 'b', 'c', 'd', 'e', 'f'];

  it('keeps everybody, and keeps them once', () => {
    // The property that matters most: this decides who is thanked on the home
    // page, so it must never drop somebody or name them twice.
    for (let run = 0; run < 200; run += 1) {
      const out = shuffled(six);
      expect(out).toHaveLength(six.length);
      expect([...out].sort()).toEqual([...six].sort());
    }
  });

  it('does not reorder the array it was given', () => {
    const input = [...six];
    shuffled(input);
    expect(input).toEqual(six);
  });

  it('is a real permutation, not an approximation of one', () => {
    // Fisher-Yates with a known sequence, checked by hand. `random()` is called
    // once per index from the end down, and j = floor(r * (i + 1)).
    //
    //   i=3, r=0.99 -> j=3, swap 3 with itself   [a, b, c, d]
    //   i=2, r=0.00 -> j=0, swap 2 and 0         [c, b, a, d]
    //   i=1, r=0.50 -> j=1, swap 1 with itself   [c, b, a, d]
    const sequence = [0.99, 0.0, 0.5];
    let call = 0;
    expect(shuffled(['a', 'b', 'c', 'd'], () => sequence[call++])).toEqual([
      'c',
      'b',
      'a',
      'd',
    ]);
  });

  it('reaches every position, including the last', () => {
    // The off-by-one this guards against is excluding `j === i`, which makes
    // some orders impossible — most visibly by never leaving an item where it
    // started. Over 400 runs each of six items should land in each of the six
    // slots at least once.
    const seen = six.map(() => new Set<number>());
    for (let run = 0; run < 400; run += 1) {
      shuffled(six).forEach((item, index) => seen[six.indexOf(item)].add(index));
    }
    for (const positions of seen) expect(positions.size).toBe(six.length);
  });

  it('handles the sizes that are not a shuffle at all', () => {
    expect(shuffled([])).toEqual([]);
    expect(shuffled(['only'])).toEqual(['only']);
  });
});

describe('donorMoreLabel', () => {
  it('counts the tail of the row', () => {
    expect(donorMoreLabel(1)).toBe('+1 more');
    expect(donorMoreLabel(1234)).toBe('+1,234 more');
  });
});

describe('byNewestFirst', () => {
  const at = (createdAt: string, subject = 'did:plc:aaa') => ({ subject, createdAt });

  it('puts the most recent verification first', () => {
    const sorted = [
      at('2026-01-01T00:00:00.000Z'),
      at('2026-08-05T00:00:00.000Z'),
      at('2026-04-01T00:00:00.000Z'),
    ].sort(byNewestFirst);

    expect(sorted.map((d) => d.createdAt)).toEqual([
      '2026-08-05T00:00:00.000Z',
      '2026-04-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z',
    ]);
  });

  it('breaks a tie the same way every time', () => {
    // Two records written in the same millisecond is not hypothetical when the
    // list is small and the writes are a click apart; without a tiebreaker the
    // order would be whatever the PDS paged them in, and could differ between
    // two renders of the same screen.
    const same = '2026-08-05T00:00:00.000Z';
    const one = [at(same, 'did:plc:bbb'), at(same, 'did:plc:aaa')].sort(byNewestFirst);
    const two = [at(same, 'did:plc:aaa'), at(same, 'did:plc:bbb')].sort(byNewestFirst);

    expect(one).toEqual(two);
    expect(one[0].subject).toBe('did:plc:aaa');
  });
});
