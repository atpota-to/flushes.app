/**
 * The OAuth scope Flushes requests.
 *
 * This used to be `atproto transition:generic`, the migration-era placeholder
 * that grants a client permission to call essentially any XRPC method as the
 * user: read and write every collection in their repo, including
 * `app.bsky.feed.post` and `app.bsky.graph.block`. A bathroom-status app was
 * asking for permission to post to and delete from someone's Bluesky timeline.
 *
 * What the session actually does is three calls, all in `src/lib/api-client.ts`,
 * all against one collection:
 *
 *   createRecord  im.flushing.right.now   (post a flush)
 *   putRecord     im.flushing.right.now   (edit a flush)
 *   deleteRecord  im.flushing.right.now   (delete a flush)
 *
 * So that is exactly what we ask for, and nothing else.
 *
 * Scope syntax (from @atproto/oauth-scopes `repo-permission.ts`): the
 * positional parameter is the collection, and `action` is a repeatable
 * parameter that defaults to all three actions when omitted. So bare
 * `repo:<nsid>` means create + update + delete on that collection — writing
 * the actions out explicitly normalizes to the identical string. It cannot
 * reach any other collection: `RepoPermission.matches()` requires the
 * collection to be listed literally or via `*`, and we never use `*`.
 *
 * Reads are deliberately absent. Repo records are world-readable, and every
 * read path in this app (the feed, profiles, stats) goes out unauthenticated
 * to the PDS or the AppView, so no `rpc:` grant is needed.
 */

/** The one collection this app writes. */
export const FLUSHING_NSID = 'im.flushing.right.now';

/**
 * Advertised in the client metadata document and requested at sign-in. These
 * must agree: per the atproto OAuth PAR spec the requested scope has to be a
 * subset of what the metadata advertises, and here it is the same string.
 *
 *   atproto                      identifies the user; grants nothing on its own
 *   repo:im.flushing.right.now   create, update and delete on that collection
 */
export const SCOPE = `atproto repo:${FLUSHING_NSID}`;
