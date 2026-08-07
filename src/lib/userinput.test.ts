import { describe, expect, it } from 'vitest';
import {
  DISCUSSION_NSID,
  FEEDBACK_REPLY_NSID,
  LIMITS,
  SPACE_NSID,
  STATUS_NSID,
  STATUS_META,
  STATUS_STATES,
  isStatusState,
  latestStatus,
  parseDiscussion,
  parseFeedbackReply,
  parseModeration,
  parseRef,
  parseSpace,
  parseStatus,
  parseUri,
  toUri,
  withinLimit,
  type Status,
} from './userinput';

/**
 * The parsers are the boundary between this app and other people's
 * repositories, so most of what is worth testing here is what they do with a
 * record nobody would write on purpose.
 */

const OWNER = 'did:plc:owner';
const AUTHOR = 'did:plc:author';
const SPACE_URI = `at://${OWNER}/${SPACE_NSID}/3aaa`;
const SPACE_CID = 'bafyspace';
const DISCUSSION_URI = `at://${AUTHOR}/${DISCUSSION_NSID}/3bbb`;

const spaceRef = { uri: SPACE_URI, cid: SPACE_CID };
const discussionRef = { uri: DISCUSSION_URI, cid: 'bafydisc' };

describe('parseUri', () => {
  it('splits a well-formed at:// uri', () => {
    expect(parseUri(DISCUSSION_URI)).toEqual({
      repo: AUTHOR,
      collection: DISCUSSION_NSID,
      rkey: '3bbb',
    });
  });

  it('rejects anything that is not one', () => {
    // The empty-segment case is the one a naive `split('/')` length check lets
    // through, and it produces a request with an empty collection.
    expect(parseUri(`at://${AUTHOR}//3bbb`)).toBeNull();
    expect(parseUri(`at://${AUTHOR}/x/y/z`)).toBeNull();
    expect(parseUri('https://example.com/a/b')).toBeNull();
    expect(parseUri('')).toBeNull();
    expect(parseUri(null)).toBeNull();
    expect(parseUri(42)).toBeNull();
  });

  it('round-trips with toUri', () => {
    expect(toUri(AUTHOR, DISCUSSION_NSID, '3bbb')).toBe(DISCUSSION_URI);
  });
});

describe('parseRef', () => {
  it('requires both halves of a strongRef', () => {
    expect(parseRef({ uri: SPACE_URI, cid: SPACE_CID })).toEqual(spaceRef);
    expect(parseRef({ uri: SPACE_URI })).toBeNull();
    expect(parseRef({ uri: SPACE_URI, cid: '' })).toBeNull();
    expect(parseRef(null)).toBeNull();
  });

  it('enforces the collection when one is named', () => {
    // The check that stops a discussion pointing its `space` at another
    // discussion, which is trivial to write by hand and would be counted on a
    // board it does not belong to.
    expect(parseRef(spaceRef, SPACE_NSID)).toEqual(spaceRef);
    expect(parseRef(discussionRef, SPACE_NSID)).toBeNull();
  });
});

describe('parseSpace', () => {
  it('reads a space and takes its owner from the uri', () => {
    const space = parseSpace(SPACE_URI, SPACE_CID, {
      name: '  Flushes  ',
      description: 'Ideas',
      tags: [{ value: 'bug', label: 'Bug' }],
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    // The owner is the repo, not a field: a `did` in the body would be a
    // self-assertion, where the repo a record sits in is enforced by a PDS.
    expect(space?.ownerDid).toBe(OWNER);
    expect(space?.name).toBe('Flushes');
    expect(space?.tags).toEqual([{ value: 'bug', label: 'Bug' }]);
  });

  it('labels a tag with its own value when the label is missing', () => {
    const space = parseSpace(SPACE_URI, SPACE_CID, {
      name: 'Flushes',
      tags: [{ value: 'bug' }, { value: 'bug', label: 'Duplicate' }, { label: 'no value' }],
    });

    // Deduplicated by value, and the entry with no value at all is dropped.
    expect(space?.tags).toEqual([{ value: 'bug', label: 'bug' }]);
  });

  it('drops a space with no name, and one at the wrong collection', () => {
    expect(parseSpace(SPACE_URI, SPACE_CID, { name: '   ' })).toBeNull();
    expect(parseSpace(SPACE_URI, SPACE_CID, {})).toBeNull();
    expect(parseSpace(DISCUSSION_URI, SPACE_CID, { name: 'Flushes' })).toBeNull();
  });
});

describe('parseDiscussion', () => {
  const value = {
    space: spaceRef,
    title: 'Add a dark mode',
    body: 'It is bright at night.',
    tags: ['feature', 'design'],
    createdAt: '2026-01-02T00:00:00.000Z',
  };

  it('reads a discussion', () => {
    const discussion = parseDiscussion(DISCUSSION_URI, 'bafydisc', value);
    expect(discussion).toMatchObject({
      authorDid: AUTHOR,
      spaceUri: SPACE_URI,
      title: 'Add a dark mode',
      tags: ['feature', 'design'],
      imageCount: 0,
    });
  });

  it('drops one with no usable space ref', () => {
    // A discussion's whole identity is the board it was filed on, so this is
    // fatal rather than defaulted.
    expect(parseDiscussion(DISCUSSION_URI, 'c', { ...value, space: undefined })).toBeNull();
    expect(
      parseDiscussion(DISCUSSION_URI, 'c', { ...value, space: { uri: SPACE_URI } }),
    ).toBeNull();
    expect(parseDiscussion(DISCUSSION_URI, 'c', { ...value, space: discussionRef })).toBeNull();
  });

  it('drops one with no title, but keeps one with no body', () => {
    // A truncated title is a different sentence, so titles are dropped rather
    // than cut; a body is prose and survives its own absence.
    expect(parseDiscussion(DISCUSSION_URI, 'c', { ...value, title: '  ' })).toBeNull();
    expect(parseDiscussion(DISCUSSION_URI, 'c', { ...value, body: undefined })?.body).toBeNull();
  });

  it('caps and deduplicates tags without dropping the record', () => {
    const discussion = parseDiscussion(DISCUSSION_URI, 'c', {
      ...value,
      tags: ['a', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 42, ''],
    });
    expect(discussion?.tags).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    expect(discussion?.tags.length).toBe(LIMITS.discussionTags);
  });

  it('truncates an over-long body rather than losing the report', () => {
    const long = 'x'.repeat(LIMITS.discussionBody.bytes + 500);
    const discussion = parseDiscussion(DISCUSSION_URI, 'c', { ...value, body: long });
    expect(discussion?.body?.length).toBe(LIMITS.discussionBody.bytes);
  });

  it('counts images without reading them', () => {
    const discussion = parseDiscussion(DISCUSSION_URI, 'c', {
      ...value,
      images: [{ image: {} }, { image: {} }],
    });
    expect(discussion?.imageCount).toBe(2);
  });
});

describe('parseFeedbackReply', () => {
  const replyUri = `at://${AUTHOR}/${FEEDBACK_REPLY_NSID}/3ccc`;

  it('normalises a missing or unusable parent to null', () => {
    const base = { subject: discussionRef, body: 'Yes please', createdAt: '2026-01-03T00:00:00Z' };

    expect(parseFeedbackReply(replyUri, 'c', base)?.parentUri).toBeNull();
    // A parent naming the discussion is the same thing as no parent — the
    // lexicon spells "top level" as an absent field.
    expect(parseFeedbackReply(replyUri, 'c', { ...base, parent: discussionRef })?.parentUri).toBeNull();

    const parent = { uri: `at://${AUTHOR}/${FEEDBACK_REPLY_NSID}/3ddd`, cid: 'bafyp' };
    expect(parseFeedbackReply(replyUri, 'c', { ...base, parent })?.parentUri).toBe(parent.uri);
  });

  it('refuses a reply that is its own parent', () => {
    // Writable by hand, and it would otherwise be a node whose parent is
    // itself for the thread builder to walk into.
    const parsed = parseFeedbackReply(replyUri, 'c', {
      subject: discussionRef,
      parent: { uri: replyUri, cid: 'c' },
      body: 'loop',
      createdAt: '2026-01-03T00:00:00Z',
    });
    expect(parsed?.parentUri).toBeNull();
  });

  it('drops a reply with no body or no subject', () => {
    expect(
      parseFeedbackReply(replyUri, 'c', { subject: discussionRef, body: '  ' }),
    ).toBeNull();
    expect(parseFeedbackReply(replyUri, 'c', { body: 'hi' })).toBeNull();
  });
});

describe('parseStatus', () => {
  const statusUri = `at://${OWNER}/${STATUS_NSID}/3eee`;

  it('reads a status', () => {
    const status = parseStatus(statusUri, {
      subject: discussionRef,
      state: 'planned',
      note: 'Next release.',
      createdAt: '2026-02-01T00:00:00.000Z',
    });
    expect(status).toMatchObject({ state: 'planned', note: 'Next release.' });
  });

  it('rejects a state outside the enum', () => {
    expect(
      parseStatus(statusUri, { subject: discussionRef, state: 'shipping', createdAt: 'x' }),
    ).toBeNull();
  });

  it('keeps duplicateOf only on a duplicate', () => {
    const other = { uri: `at://${AUTHOR}/${DISCUSSION_NSID}/3fff`, cid: 'bafyo' };

    expect(
      parseStatus(statusUri, {
        subject: discussionRef,
        state: 'duplicate',
        duplicateOf: other,
        createdAt: 'x',
      })?.duplicateOfUri,
    ).toBe(other.uri);

    // Dropped on every other state, so no surface has to decide what a pointer
    // to a canonical discussion means on a `planned`.
    expect(
      parseStatus(statusUri, {
        subject: discussionRef,
        state: 'planned',
        duplicateOf: other,
        createdAt: 'x',
      })?.duplicateOfUri,
    ).toBeNull();
  });
});

describe('parseModeration', () => {
  it('requires a subject and a space', () => {
    expect(parseModeration({ subject: discussionRef, space: spaceRef })).toEqual({
      subjectUri: DISCUSSION_URI,
      spaceUri: SPACE_URI,
    });
    expect(parseModeration({ subject: discussionRef })).toBeNull();
    // A space ref pointing at something that is not a space is not a space.
    expect(parseModeration({ subject: discussionRef, space: discussionRef })).toBeNull();
  });
});

describe('latestStatus', () => {
  const at = (createdAt: string, uri: string, state: Status['state'] = 'planned'): Status => ({
    uri,
    subjectUri: DISCUSSION_URI,
    state,
    note: null,
    duplicateOfUri: null,
    createdAt,
  });

  it('takes the newest createdAt', () => {
    const latest = latestStatus([
      at('2026-01-01T00:00:00Z', 'a', 'planned'),
      at('2026-03-01T00:00:00Z', 'b', 'implemented'),
      at('2026-02-01T00:00:00Z', 'c', 'declined'),
    ]);
    expect(latest?.state).toBe('implemented');
  });

  it('breaks a tie on the record key, so the answer is stable', () => {
    // Two statuses stamped in the same millisecond must resolve the same way on
    // every request rather than depending on the order they came back in.
    const same = '2026-01-01T00:00:00.000Z';
    const forwards = latestStatus([at(same, 'a'), at(same, 'b')]);
    const backwards = latestStatus([at(same, 'b'), at(same, 'a')]);
    expect(forwards?.uri).toBe('b');
    expect(backwards?.uri).toBe('b');
  });

  it('survives an unparseable timestamp', () => {
    const latest = latestStatus([at('not a date', 'a'), at('2026-01-01T00:00:00Z', 'b')]);
    expect(latest?.uri).toBe('b');
  });

  it('answers null for nothing', () => {
    expect(latestStatus([])).toBeNull();
  });
});

describe('the status vocabulary', () => {
  it('has a label and a tone for every state', () => {
    for (const state of STATUS_STATES) {
      expect(STATUS_META[state].label).toBeTruthy();
      expect(['open', 'live', 'done', 'shut']).toContain(STATUS_META[state].tone);
    }
  });

  it('recognises exactly the nine states', () => {
    for (const state of STATUS_STATES) expect(isStatusState(state)).toBe(true);
    expect(isStatusState('shipping')).toBe(false);
    expect(isStatusState(null)).toBe(false);
  });
});

describe('withinLimit', () => {
  it('checks graphemes and bytes, not string length', () => {
    // The pair exists because lexicon `maxLength` counts UTF-8 bytes: a title
    // can satisfy the grapheme cap and still be refused by a PDS.
    expect(withinLimit('hello', LIMITS.discussionTitle)).toBe(true);
    expect(withinLimit('x'.repeat(301), LIMITS.discussionTitle)).toBe(false);

    // 250 four-byte emoji is 250 graphemes (inside the 300 cap) and 1000 bytes
    // (past the 600 one), so only the byte half catches it.
    const emoji = '🚽'.repeat(250);
    expect(withinLimit(emoji, LIMITS.discussionTitle)).toBe(false);
  });
});
