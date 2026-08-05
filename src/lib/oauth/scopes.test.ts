import { describe, expect, it } from 'vitest';
import {
  DONOR_NSID,
  FLUSHING_NSID,
  PREFERENCES_NSID,
  REACTION_NSID,
  SCOPE,
  grantsCollection,
} from './scopes';

/** What a session issued before the preferences collection existed carries. */
const OLD_GRANT =
  'atproto repo:im.flushing.right.now repo:im.flushing.reaction ' +
  'repo:im.flushing.reply repo:im.flushing.fundraiser';

describe('grantsCollection', () => {
  it('accepts the scope this build asks for', () => {
    expect(grantsCollection(SCOPE, PREFERENCES_NSID)).toBe(true);
    expect(grantsCollection(SCOPE, FLUSHING_NSID)).toBe(true);
    expect(grantsCollection(SCOPE, REACTION_NSID)).toBe(true);
    expect(grantsCollection(SCOPE, DONOR_NSID)).toBe(true);
  });

  it('reports the missing grant on a session issued before this change', () => {
    // The case the whole check exists for. Everything the old grant did cover
    // still works, which is why nobody is signed out to fix this.
    expect(grantsCollection(OLD_GRANT, PREFERENCES_NSID)).toBe(false);
    expect(grantsCollection(OLD_GRANT, FLUSHING_NSID)).toBe(true);
    expect(grantsCollection(OLD_GRANT, REACTION_NSID)).toBe(true);
  });

  it('accepts the parameterised spelling of the same grant', () => {
    // This client asks for the bare `repo:<nsid>`, which grants all three
    // actions, but the parameterised form is equally legal and is what a server
    // may echo back if it normalises differently.
    const granted =
      'atproto repo:im.flushing.preferences?action=create&action=update&action=delete';

    expect(grantsCollection(granted, PREFERENCES_NSID)).toBe(true);
  });

  it('does not let a longer NSID satisfy a shorter one', () => {
    // The bug a bare `startsWith` would have: `im.flushing.right.nowhere` is a
    // different collection, and treating it as a grant on `im.flushing.right.now`
    // would skip the reconnect prompt for somebody who genuinely needs it.
    expect(grantsCollection('repo:im.flushing.right.nowhere', FLUSHING_NSID)).toBe(false);
    expect(grantsCollection('repo:im.flushing.preferences.v2', PREFERENCES_NSID)).toBe(
      false,
    );
  });

  it('is not fooled by a collection named inside another token', () => {
    expect(grantsCollection('rpc:im.flushing.preferences', PREFERENCES_NSID)).toBe(false);
    expect(grantsCollection('atproto', PREFERENCES_NSID)).toBe(false);
    expect(grantsCollection('', PREFERENCES_NSID)).toBe(false);
  });

  it('tolerates the whitespace a scope string can arrive with', () => {
    // Scope is space-delimited by the spec, but nothing guarantees single
    // spaces, and a leading or trailing one is common enough.
    expect(
      grantsCollection('  atproto   repo:im.flushing.preferences  ', PREFERENCES_NSID),
    ).toBe(true);
    expect(grantsCollection('atproto\nrepo:im.flushing.preferences', PREFERENCES_NSID)).toBe(
      true,
    );
  });
});

describe('SCOPE', () => {
  it('names every collection this app writes, and nothing else', () => {
    // The guarantee the scopes module exists to keep: no app.bsky.* anywhere,
    // and no wildcard, so a session cannot post, follow or block on somebody's
    // Bluesky account.
    const tokens = SCOPE.split(' ');

    expect(tokens[0]).toBe('atproto');
    expect(tokens.slice(1).every((t) => t.startsWith('repo:im.flushing.'))).toBe(true);
    expect(SCOPE).not.toContain('*');
    expect(SCOPE).not.toContain('app.bsky');
  });
});
