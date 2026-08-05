import { describe, expect, it } from 'vitest';

import {
  canonical,
  isInNamespace,
  loadLexicons,
  nsidFromPath,
  planSync,
  SCHEMA_COLLECTION,
} from './publish-lexicons.mjs';

/** A published record as `listRecords` hands it back. */
const published = (rkey, value) => ({ rkey, cid: `cid-${rkey}`, value });

/** A local schema as `loadLexicons` hands it back. */
const localLexicon = (nsid, defs = { main: { type: 'record' } }) => ({
  nsid,
  file: `${nsid.split('.').join('/')}.json`,
  record: { lexicon: 1, id: nsid, defs, $type: SCHEMA_COLLECTION },
});

describe('nsidFromPath', () => {
  it('reads the NSID off the path', () => {
    expect(nsidFromPath('im/flushing/right/now.json')).toBe('im.flushing.right.now');
    expect(nsidFromPath('im/flushing/reaction.json')).toBe('im.flushing.reaction');
  });
});

describe('isInNamespace', () => {
  it('accepts the namespace itself and anything under it', () => {
    expect(isInNamespace('im.flushing')).toBe(true);
    expect(isInNamespace('im.flushing.reply')).toBe(true);
    expect(isInNamespace('im.flushing.right.now')).toBe(true);
  });

  // The same trap `grantsCollection` in src/lib/oauth/scopes.ts avoids: a bare
  // prefix test would sweep a neighbour whose name merely starts the same way.
  it('does not treat a longer name as a child', () => {
    expect(isInNamespace('im.flushingtoo.record')).toBe(false);
    expect(isInNamespace('app.bsky.feed.post')).toBe(false);
  });
});

describe('canonical', () => {
  it('ignores key order, because the PDS does not preserve it', () => {
    expect(canonical({ id: 'a', lexicon: 1 })).toBe(canonical({ lexicon: 1, id: 'a' }));
  });

  it('keeps array order, because a lexicon relies on it', () => {
    expect(canonical(['a', 'b'])).not.toBe(canonical(['b', 'a']));
  });

  it('separates values a loose comparison would merge', () => {
    expect(canonical({ a: 1 })).not.toBe(canonical({ a: '1' }));
    expect(canonical(null)).not.toBe(canonical('null'));
    expect(canonical(false)).not.toBe(canonical(0));
  });
});

describe('planSync', () => {
  it('adds what the repo has never seen', () => {
    const local = [localLexicon('im.flushing.reply')];
    const plan = planSync({ local, remote: [] });

    expect(plan.create.map((l) => l.nsid)).toEqual(['im.flushing.reply']);
    expect(plan.update).toEqual([]);
    expect(plan.remove).toEqual([]);
  });

  it('leaves an unchanged schema alone even when the repo reordered its keys', () => {
    const local = [localLexicon('im.flushing.reply')];
    const remote = [
      published('im.flushing.reply', {
        $type: SCHEMA_COLLECTION,
        defs: { main: { type: 'record' } },
        id: 'im.flushing.reply',
        lexicon: 1,
      }),
    ];

    const plan = planSync({ local, remote });
    expect(plan.unchanged.map((l) => l.nsid)).toEqual(['im.flushing.reply']);
    expect(plan.create).toEqual([]);
    expect(plan.update).toEqual([]);
  });

  it('writes a schema whose definition moved on', () => {
    const local = [localLexicon('im.flushing.reply', { main: { type: 'record', key: 'tid' } })];
    const remote = [
      published('im.flushing.reply', {
        lexicon: 1,
        id: 'im.flushing.reply',
        defs: { main: { type: 'record' } },
        $type: SCHEMA_COLLECTION,
      }),
    ];

    expect(planSync({ local, remote }).update.map((l) => l.nsid)).toEqual(['im.flushing.reply']);
  });

  it('deletes a schema whose file is gone', () => {
    const remote = [published('im.flushing.retired', { lexicon: 1, id: 'im.flushing.retired' })];

    expect(planSync({ local: [], remote }).remove.map((r) => r.rkey)).toEqual([
      'im.flushing.retired',
    ]);
  });

  it('reports rather than deletes when pruning is off', () => {
    const remote = [published('im.flushing.retired', { lexicon: 1, id: 'im.flushing.retired' })];
    const plan = planSync({ local: [], remote, prune: false });

    expect(plan.remove).toEqual([]);
    expect(plan.stale.map((r) => r.rkey)).toEqual(['im.flushing.retired']);
  });

  it('never deletes a schema published from outside the namespace', () => {
    const remote = [
      published('app.someoneelse.thing', { lexicon: 1, id: 'app.someoneelse.thing' }),
      published('im.flushing.retired', { lexicon: 1, id: 'im.flushing.retired' }),
    ];
    const plan = planSync({ local: [], remote });

    expect(plan.foreign.map((r) => r.rkey)).toEqual(['app.someoneelse.thing']);
    expect(plan.remove.map((r) => r.rkey)).toEqual(['im.flushing.retired']);
  });
});

describe('loadLexicons', () => {
  it('reads this repo, and every id agrees with its path', async () => {
    const lexicons = await loadLexicons();
    const nsids = lexicons.map((l) => l.nsid);

    expect(nsids).toContain('im.flushing.right.now');
    expect(nsids).toContain('im.flushing.authApp');
    for (const lexicon of lexicons) {
      expect(lexicon.record.id).toBe(lexicon.nsid);
      expect(lexicon.record.$type).toBe(SCHEMA_COLLECTION);
      expect(lexicon.record.lexicon).toBe(1);
    }
  });

  it('publishes every collection the OAuth scope names', async () => {
    const nsids = new Set((await loadLexicons()).map((l) => l.nsid));

    for (const collection of [
      'im.flushing.right.now',
      'im.flushing.reaction',
      'im.flushing.reply',
      'im.flushing.preferences',
      'im.flushing.fundraiser',
      'im.flushing.donor',
    ]) {
      expect(nsids).toContain(collection);
    }
  });
});

describe('im.flushing.authApp', () => {
  it('grants writes on everything a session writes, and nothing /admin writes', async () => {
    const lexicons = await loadLexicons();
    const set = lexicons.find((l) => l.nsid === 'im.flushing.authApp');
    const [permission, ...rest] = set.record.defs.main.permissions;

    expect(set.record.defs.main.type).toBe('permission-set');
    expect(rest).toEqual([]);
    expect(permission.resource).toBe('repo');
    expect(permission.collection).toEqual([
      'im.flushing.right.now',
      'im.flushing.reaction',
      'im.flushing.reply',
      'im.flushing.preferences',
    ]);
    // The two deliberately left out. Both are written from /admin by the
    // account that runs the site, and belong on nobody else's consent screen.
    expect(permission.collection).not.toContain('im.flushing.fundraiser');
    expect(permission.collection).not.toContain('im.flushing.donor');
  });

  // A permission set may only name resources inside its own NSID group; a set
  // at im.flushing.* naming an app.bsky.* collection would be rejected by the
  // authorization server rather than quietly ignored.
  it('stays inside its own namespace', async () => {
    const lexicons = await loadLexicons();
    const set = lexicons.find((l) => l.nsid === 'im.flushing.authApp');

    for (const permission of set.record.defs.main.permissions) {
      for (const collection of permission.collection ?? []) {
        expect(isInNamespace(collection)).toBe(true);
      }
    }
  });
});
