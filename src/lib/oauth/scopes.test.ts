import { describe, expect, it } from 'vitest';
import {
  DONOR_NSID,
  FLUSHING_NSID,
  FUNDRAISER_NSID,
  PERMISSION_SET_COLLECTIONS,
  PERMISSION_SET_NSID,
  PREFERENCES_NSID,
  REACTION_NSID,
  SCOPE,
  grantsCollection,
} from './scopes';
// The published article rather than a copy of it: this is the file that
// scripts/publish-lexicons.mjs uploads, so a test against it is a test against
// what the network will see.
import authApp from '../../../lexicons/im/flushing/authApp.json';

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

describe('im.flushing.authApp', () => {
  const permissions = authApp.defs.main.permissions;

  it('is the lexicon the constant names', () => {
    expect(authApp.id).toBe(PERMISSION_SET_NSID);
    expect(authApp.lexicon).toBe(1);
    expect(authApp.defs.main.type).toBe('permission-set');
  });

  // The drift this exists to catch: adding a collection to SCOPE and leaving
  // the published set describing the old list. Both sides name the same
  // collections or this fails.
  it('grants what SCOPE grants, minus the two only /admin writes', () => {
    const granted = permissions.flatMap((permission) => permission.collection ?? []);
    expect(granted).toEqual([...PERMISSION_SET_COLLECTIONS]);

    for (const collection of granted) {
      expect(grantsCollection(SCOPE, collection)).toBe(true);
    }

    // Excluded on purpose, and still in SCOPE: a fixed scope has to cover the
    // site's own account, a permission set describing the app does not.
    for (const adminOnly of [FUNDRAISER_NSID, DONOR_NSID]) {
      expect(granted).not.toContain(adminOnly);
      expect(grantsCollection(SCOPE, adminOnly)).toBe(true);
    }
  });

  it('asks for repo writes and nothing wider', () => {
    // A permission set may only name resources inside its own NSID group, and
    // `blob:*/*` cannot go in one at all, so anything here that is not a
    // repo permission on an im.flushing.* collection would be rejected by the
    // authorization server rather than quietly ignored.
    for (const permission of permissions) {
      expect(permission.type).toBe('permission');
      expect(permission.resource).toBe('repo');
      expect(permission.action).toEqual(['create', 'update', 'delete']);
      for (const collection of permission.collection ?? []) {
        expect(collection.startsWith('im.flushing.')).toBe(true);
      }
    }
  });
});
