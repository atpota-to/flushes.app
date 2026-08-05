import { describe, expect, it } from 'vitest';
import {
  byNewestFirst,
  isDid,
  isHandle,
  parseDonorDids,
  parseDonorRecord,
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
