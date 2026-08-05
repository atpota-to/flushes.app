import { describe, expect, it } from 'vitest';
import {
  MAX_RECENT_ACCOUNTS,
  addRecentAccount,
  parseRecentAccounts,
  removeRecentAccount,
  updateRecentHandles,
  type RecentAccount,
} from './recent-accounts';

function account(
  did: string,
  handle: string,
  lastUsedAt = '2026-08-01T00:00:00.000Z',
): RecentAccount {
  return { did, handle, lastUsedAt };
}

describe('parseRecentAccounts', () => {
  it('reads a stored list back', () => {
    expect(
      parseRecentAccounts([
        { did: 'did:plc:alice', handle: 'alice.bsky.social', lastUsedAt: '2026-08-01T00:00:00.000Z' },
      ]),
    ).toEqual([account('did:plc:alice', 'alice.bsky.social')]);
  });

  it('is an empty list for anything that is not one', () => {
    for (const value of [null, undefined, 'alice.bsky.social', 42, {}]) {
      expect(parseRecentAccounts(value)).toEqual([]);
    }
  });

  it('drops entries that are not a whole account', () => {
    expect(
      parseRecentAccounts([
        { did: 'did:plc:alice' },
        { handle: 'bob.bsky.social' },
        { did: 'not-a-did', handle: 'carol.bsky.social' },
        { did: 'did:plc:dave', handle: 'nodots' },
        null,
        'did:plc:erin',
        { did: 'did:plc:frank', handle: 'frank.example.com' },
      ]),
    ).toEqual([account('did:plc:frank', 'frank.example.com', '')]);
  });

  /**
   * The one that matters. A handle goes on screen behind an @, so anything the
   * protocol would not accept as a handle must not survive being stored.
   */
  it('refuses handles that are not domain names', () => {
    const rejected = [
      'javascript:alert(1)',
      '<img src=x onerror=alert(1)>.example.com',
      'alice bsky.social',
      'alice@bsky.social',
      '-alice.bsky.social',
      'alice..social',
      `${'a'.repeat(254)}.com`,
    ];

    for (const handle of rejected) {
      expect(parseRecentAccounts([{ did: 'did:plc:alice', handle }])).toEqual([]);
    }
  });

  it('lowercases, since that is the canonical form', () => {
    expect(parseRecentAccounts([{ did: 'did:plc:alice', handle: 'Alice.BSky.Social' }])).toEqual([
      account('did:plc:alice', 'alice.bsky.social', ''),
    ]);
  });

  it('keeps one row per account', () => {
    const parsed = parseRecentAccounts([
      { did: 'did:plc:alice', handle: 'alice.bsky.social', lastUsedAt: '2026-08-01T00:00:00.000Z' },
      { did: 'did:plc:alice', handle: 'alice.example.com', lastUsedAt: '2026-07-01T00:00:00.000Z' },
    ]);

    expect(parsed).toEqual([account('did:plc:alice', 'alice.bsky.social')]);
  });

  it('puts the most recently used first, whatever order it was stored in', () => {
    const parsed = parseRecentAccounts([
      { did: 'did:plc:old', handle: 'old.bsky.social', lastUsedAt: '2026-01-01T00:00:00.000Z' },
      { did: 'did:plc:undated', handle: 'undated.bsky.social' },
      { did: 'did:plc:new', handle: 'new.bsky.social', lastUsedAt: '2026-08-01T00:00:00.000Z' },
    ]);

    expect(parsed.map((entry) => entry.did)).toEqual([
      'did:plc:new',
      'did:plc:old',
      'did:plc:undated',
    ]);
  });

  it('treats an unparseable timestamp as no timestamp', () => {
    expect(
      parseRecentAccounts([
        { did: 'did:plc:alice', handle: 'alice.bsky.social', lastUsedAt: 'zzz-most-recent' },
      ]),
    ).toEqual([account('did:plc:alice', 'alice.bsky.social', '')]);
  });

  it('caps a list somebody grew by hand', () => {
    const stored = Array.from({ length: 40 }, (_, index) => ({
      did: `did:plc:user${index}`,
      handle: `user${index}.bsky.social`,
      lastUsedAt: '2026-08-01T00:00:00.000Z',
    }));

    expect(parseRecentAccounts(stored)).toHaveLength(MAX_RECENT_ACCOUNTS);
  });
});

describe('addRecentAccount', () => {
  const now = '2026-08-05T12:00:00.000Z';

  it('puts a new account at the front', () => {
    const list = addRecentAccount(
      [account('did:plc:alice', 'alice.bsky.social')],
      { did: 'did:plc:bob', handle: 'bob.bsky.social' },
      now,
    );

    expect(list).toEqual([
      account('did:plc:bob', 'bob.bsky.social', now),
      account('did:plc:alice', 'alice.bsky.social'),
    ]);
  });

  /**
   * A handle can move between sign-ins. The DID is what says these are the
   * same person, so the row is updated rather than joined by a second one.
   */
  it('moves an account already in the list rather than repeating it', () => {
    const list = addRecentAccount(
      [
        account('did:plc:bob', 'bob.bsky.social'),
        account('did:plc:alice', 'alice.bsky.social'),
      ],
      { did: 'did:plc:alice', handle: 'alice.example.com' },
      now,
    );

    expect(list).toEqual([
      account('did:plc:alice', 'alice.example.com', now),
      account('did:plc:bob', 'bob.bsky.social'),
    ]);
  });

  it('drops the least recently used once the list is full', () => {
    let list: RecentAccount[] = [];
    for (let index = 0; index < MAX_RECENT_ACCOUNTS + 3; index += 1) {
      list = addRecentAccount(
        list,
        { did: `did:plc:user${index}`, handle: `user${index}.bsky.social` },
        now,
      );
    }

    expect(list).toHaveLength(MAX_RECENT_ACCOUNTS);
    expect(list[0].did).toBe(`did:plc:user${MAX_RECENT_ACCOUNTS + 2}`);
    expect(list.map((entry) => entry.did)).not.toContain('did:plc:user0');
  });

  it('leaves the list alone rather than storing something unusable', () => {
    const before = [account('did:plc:alice', 'alice.bsky.social')];

    expect(addRecentAccount(before, { did: 'alice', handle: 'alice.bsky.social' }, now)).toEqual(
      before,
    );
    expect(addRecentAccount(before, { did: 'did:plc:bob', handle: '' }, now)).toEqual(before);
  });

  it('does not edit the list it was given', () => {
    const before = [account('did:plc:alice', 'alice.bsky.social')];
    addRecentAccount(before, { did: 'did:plc:bob', handle: 'bob.bsky.social' }, now);
    expect(before).toEqual([account('did:plc:alice', 'alice.bsky.social')]);
  });
});

describe('removeRecentAccount', () => {
  it('forgets one account and keeps the rest', () => {
    const list = removeRecentAccount(
      [
        account('did:plc:alice', 'alice.bsky.social'),
        account('did:plc:bob', 'bob.bsky.social'),
      ],
      'did:plc:alice',
    );

    expect(list).toEqual([account('did:plc:bob', 'bob.bsky.social')]);
  });

  it('is a no-op for an account that is not there', () => {
    const before = [account('did:plc:alice', 'alice.bsky.social')];
    expect(removeRecentAccount(before, 'did:plc:nobody')).toEqual(before);
  });
});

describe('updateRecentHandles', () => {
  it('takes a fresher handle without reordering anything', () => {
    const list = updateRecentHandles(
      [
        account('did:plc:alice', 'alice.bsky.social', '2026-01-01T00:00:00.000Z'),
        account('did:plc:bob', 'bob.bsky.social', '2026-08-01T00:00:00.000Z'),
      ],
      new Map([['did:plc:alice', 'alice.example.com']]),
    );

    expect(list).toEqual([
      account('did:plc:alice', 'alice.example.com', '2026-01-01T00:00:00.000Z'),
      account('did:plc:bob', 'bob.bsky.social', '2026-08-01T00:00:00.000Z'),
    ]);
  });

  it('ignores unknown accounts and handles it would not have stored', () => {
    const before = [account('did:plc:alice', 'alice.bsky.social')];

    expect(
      updateRecentHandles(
        before,
        new Map([
          ['did:plc:nobody', 'nobody.bsky.social'],
          ['did:plc:alice', 'not a handle'],
        ]),
      ),
    ).toEqual(before);
  });

  it('keeps the same object when nothing changed', () => {
    const alice = account('did:plc:alice', 'alice.bsky.social');
    const list = updateRecentHandles([alice], new Map([['did:plc:alice', 'alice.bsky.social']]));
    expect(list[0]).toBe(alice);
  });
});
