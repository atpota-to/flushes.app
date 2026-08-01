/**
 * OAuth scope definitions and helpers.
 *
 * Flushes used to request `transition:generic`, the migration-era placeholder
 * that grants a client permission to call essentially any XRPC method as the
 * user: read and write every collection in their repo, including
 * `app.bsky.feed.post` and `app.bsky.graph.block`. A bathroom-status app was
 * asking for permission to post to and delete from someone's Bluesky timeline.
 *
 * What the app actually does with the session is three calls, all in
 * `src/lib/api-client.ts`, all against one collection:
 *
 *   createRecord  im.flushing.right.now   (post a flush)
 *   putRecord     im.flushing.right.now   (edit a flush)
 *   deleteRecord  im.flushing.right.now   (delete a flush)
 *
 * So the scopes below are per-action and pinned to that single NSID. Nothing
 * here can touch another collection: `RepoPermission.matches()` requires the
 * collection to be listed literally or via `*`, and we never use `*`.
 *
 * Scope syntax (from @atproto/oauth-scopes `repo-permission.ts`): the
 * positional parameter is the collection, and `action` is a repeatable
 * parameter that defaults to all three actions when omitted — so bare
 * `repo:im.flushing.right.now` would silently mean create+update+delete.
 * Always state the action explicitly.
 *
 * Reads are deliberately absent. Repo records are world-readable, and every
 * read path in this app (the feed, profiles, stats) goes out unauthenticated
 * to the PDS or the AppView, so no `rpc:` grant is needed.
 */

/** The one collection this app writes. */
export const FLUSHING_NSID = 'im.flushing.right.now';

export type ScopeId = 'create' | 'update' | 'delete';

export type GranularScope = {
  id: ScopeId;
  scope: string;
  label: string;
  hint: string;
};

export const GRANULAR_SCOPES: GranularScope[] = [
  {
    id: 'create',
    scope: `repo:${FLUSHING_NSID}?action=create`,
    label: 'Post flushes',
    hint: 'Write new flushes to your repo. Without this you can browse and view your stats, but not post.',
  },
  {
    id: 'update',
    scope: `repo:${FLUSHING_NSID}?action=update`,
    label: 'Edit flushes',
    hint: 'Change the text or emoji on a flush you already posted.',
  },
  {
    id: 'delete',
    scope: `repo:${FLUSHING_NSID}?action=delete`,
    label: 'Delete flushes',
    hint: 'Remove a flush from your repo for good.',
  },
];

/**
 * Granted to every session regardless of what the user ticks. `atproto` is the
 * mandatory base scope for any atproto OAuth client; it identifies the user and
 * grants nothing else on its own.
 */
export const BASE_SCOPE = 'atproto';

/**
 * The superset advertised in the client metadata document.
 *
 * Per the atproto OAuth PAR spec the scope requested at sign-in must be a
 * subset of what the client metadata advertises, so this has to be the union
 * of every scope any user could pick.
 */
export const METADATA_SCOPE = [
  BASE_SCOPE,
  ...GRANULAR_SCOPES.map((s) => s.scope),
].join(' ');

export const ALL_SCOPE_IDS: ReadonlySet<ScopeId> = new Set(
  GRANULAR_SCOPES.map((s) => s.id),
);

/** Build the runtime scope string from the set of ticked permissions. */
export function buildScopeString(selected: Set<ScopeId>): string {
  const granular = GRANULAR_SCOPES.filter((s) => selected.has(s.id)).map(
    (s) => s.scope,
  );
  return [BASE_SCOPE, ...granular].join(' ');
}
