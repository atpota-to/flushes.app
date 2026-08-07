import { describe, expect, it } from 'vitest';
import {
  BOARD_OWNER_DID,
  DEFAULT_SORT,
  SORT_LABELS,
  SORT_MODES,
  authorName,
  discussionPath,
  isSortMode,
  scoreOf,
  sortItems,
  type BoardItem,
} from './feedback';
import { ADMIN_DID } from './fundraiser';
import { voteDelta } from './useFeedbackVotes';

/** A board item with only the fields the functions under test read. */
function item(partial: Partial<BoardItem> & { uri: string }): BoardItem {
  return {
    cid: 'bafy',
    author: { did: 'did:plc:a', handle: null, displayName: null, avatar: null },
    title: 'A suggestion',
    body: null,
    tags: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    imageCount: 0,
    upvotes: 0,
    downvotes: 0,
    replyCount: 0,
    status: null,
    ...partial,
  };
}

describe('the board owner', () => {
  it('is the account that runs the site', () => {
    // One idea, one DID. Two would mean two sets of credentials to hold and two
    // answers to "is this official".
    expect(BOARD_OWNER_DID).toBe(ADMIN_DID);
  });
});

describe('scoreOf', () => {
  it('is net support, and can be negative', () => {
    // The board draws it as such. A feedback board that only counts enthusiasm
    // ranks the loudest request rather than the most wanted one.
    expect(scoreOf({ upvotes: 5, downvotes: 2 })).toBe(3);
    expect(scoreOf({ upvotes: 0, downvotes: 4 })).toBe(-4);
  });
});

describe('sortItems', () => {
  const older = '2026-01-01T00:00:00.000Z';
  const newer = '2026-06-01T00:00:00.000Z';

  it('ranks by score, then by newest', () => {
    const sorted = sortItems(
      [
        item({ uri: 'at://x/c/1', upvotes: 1 }),
        item({ uri: 'at://x/c/2', upvotes: 9 }),
        item({ uri: 'at://x/c/3', upvotes: 9, createdAt: newer }),
      ],
      'top',
    );
    expect(sorted.map((entry) => entry.uri)).toEqual(['at://x/c/3', 'at://x/c/2', 'at://x/c/1']);
  });

  it('counts downvotes against the ranking', () => {
    const sorted = sortItems(
      [
        item({ uri: 'at://x/c/loud', upvotes: 10, downvotes: 9 }),
        item({ uri: 'at://x/c/liked', upvotes: 5 }),
      ],
      'top',
    );
    expect(sorted[0].uri).toBe('at://x/c/liked');
  });

  it('ranks by time, and by replies, for the other two modes', () => {
    const byTime = sortItems(
      [item({ uri: 'a', createdAt: older }), item({ uri: 'b', createdAt: newer })],
      'new',
    );
    expect(byTime.map((entry) => entry.uri)).toEqual(['b', 'a']);

    const byReplies = sortItems(
      [item({ uri: 'a', replyCount: 1 }), item({ uri: 'b', replyCount: 7 })],
      'discussed',
    );
    expect(byReplies.map((entry) => entry.uri)).toEqual(['b', 'a']);
  });

  it('is stable when score and time are identical', () => {
    // Without the URI tie-break, two identical items swap places between
    // renders — which on a board where a row is a link means a link that moves
    // under the pointer.
    const input = [item({ uri: 'at://x/c/a' }), item({ uri: 'at://x/c/b' })];
    const once = sortItems(input, 'top').map((entry) => entry.uri);
    const twice = sortItems([...input].reverse(), 'top').map((entry) => entry.uri);
    expect(once).toEqual(twice);
  });

  it('does not mutate its input', () => {
    const input = [item({ uri: 'a', upvotes: 1 }), item({ uri: 'b', upvotes: 9 })];
    sortItems(input, 'top');
    expect(input.map((entry) => entry.uri)).toEqual(['a', 'b']);
  });

  it('treats an unparseable timestamp as the epoch rather than corrupting the sort', () => {
    const sorted = sortItems(
      [item({ uri: 'a', createdAt: 'the year of the flood' }), item({ uri: 'b' })],
      'new',
    );
    expect(sorted).toHaveLength(2);
    expect(sorted[0].uri).toBe('b');
  });
});

describe('the sort vocabulary', () => {
  it('has a label for every mode, and a default that is one of them', () => {
    for (const mode of SORT_MODES) expect(SORT_LABELS[mode]).toBeTruthy();
    expect(SORT_MODES).toContain(DEFAULT_SORT);
  });

  it('recognises exactly the three modes', () => {
    expect(isSortMode('top')).toBe(true);
    expect(isSortMode('hot')).toBe(false);
    expect(isSortMode(null)).toBe(false);
  });
});

describe('discussionPath', () => {
  const uri = 'at://did:plc:author/app.userinput.discussion/3abc';

  it('prefers the handle and falls back to the DID', () => {
    expect(discussionPath(uri, 'alice.example.com')).toBe(
      '/feedback/alice.example.com/3abc',
    );
    expect(discussionPath(uri, null)).toBe('/feedback/did%3Aplc%3Aauthor/3abc');
  });

  it('answers null for anything that is not an at:// uri', () => {
    expect(discussionPath('https://example.com', null)).toBeNull();
    expect(discussionPath('at://did:plc:a//3abc', null)).toBeNull();
  });
});

describe('authorName', () => {
  it('prefers a display name, then a handle, then the DID', () => {
    const base = { did: 'did:plc:a', handle: null, displayName: null, avatar: null };
    expect(authorName({ ...base, displayName: 'Alice', handle: 'a.example' })).toBe('Alice');
    expect(authorName({ ...base, handle: 'a.example' })).toBe('@a.example');
    // The DID is what is left when the AppView could not verify a handle, and
    // it is honest rather than pretty.
    expect(authorName(base)).toBe('did:plc:a');
  });
});

describe('voteDelta', () => {
  it('moves one count when a vote is cast or withdrawn', () => {
    expect(voteDelta(null, 'up')).toEqual({ up: 1, down: 0 });
    expect(voteDelta('up', null)).toEqual({ up: -1, down: 0 });
    expect(voteDelta(null, 'down')).toEqual({ up: 0, down: 1 });
  });

  it('moves both when a vote changes sides', () => {
    // The case worth having a function for: a switch is not one increment, and
    // getting it wrong drifts a count by one every time somebody changes their
    // mind.
    expect(voteDelta('up', 'down')).toEqual({ up: -1, down: 1 });
    expect(voteDelta('down', 'up')).toEqual({ up: 1, down: -1 });
  });

  it('moves nothing when nothing changed', () => {
    expect(voteDelta('up', 'up')).toEqual({ up: 0, down: 0 });
    expect(voteDelta(null, null)).toEqual({ up: 0, down: 0 });
  });
});
