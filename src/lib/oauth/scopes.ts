/**
 * The OAuth scope Flushes requests.
 *
 * This used to be `atproto transition:generic`, the migration-era placeholder
 * that grants a client permission to call essentially any XRPC method as the
 * user: read and write every collection in their repo, including
 * `app.bsky.feed.post` and `app.bsky.graph.block`. A bathroom-status app was
 * asking for permission to post to and delete from someone's Bluesky timeline.
 *
 * What the session actually does is write records in three collections, all
 * from `src/lib/api-client.ts`, all under `im.flushing.*`:
 *
 *   createRecord  im.flushing.right.now   (post a flush)
 *   putRecord     im.flushing.right.now   (edit a flush)
 *   deleteRecord  im.flushing.right.now   (delete a flush)
 *   createRecord  im.flushing.reaction    (react to a flush)
 *   deleteRecord  im.flushing.reaction    (take a reaction back)
 *   createRecord  im.flushing.reply       (reply to a flush or a reply)
 *   deleteRecord  im.flushing.reply       (delete your own reply)
 *   listRecords   im.flushing.reaction    (which flushes you already reacted to)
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
 * That literal-match rule is why adding reactions and replies means adding two
 * more `repo:` grants rather than widening one. There is no `repo:im.flushing.*`
 * here and there deliberately isn't: each NSID is its own grant, named in full,
 * so the consent screen enumerates precisely three collections and a future
 * `im.flushing.something-else` would need this file changed before it could be
 * written. Nothing in the wider list is `app.bsky.*`, so the guarantee that
 * motivated the narrowing still holds — this session cannot post, like, follow
 * or block on the user's Bluesky account, and cannot touch any collection it
 * did not name.
 *
 * Reads are deliberately absent. Repo records are world-readable, and every
 * read path in this app (the feed, profiles, stats, and the Constellation-backed
 * reaction and reply hydration) goes out unauthenticated to the PDS or the
 * AppView, so no `rpc:` grant is needed. The one authenticated read — listing
 * your own reactions so the UI can show what you already reacted to before
 * Constellation catches up — is `com.atproto.repo.listRecords` against your own
 * repo, which `repo:im.flushing.reaction` already covers.
 */

/** The collection a flush lives in. */
export const FLUSHING_NSID = 'im.flushing.right.now';

/** The collection a reaction to a flush lives in. */
export const REACTION_NSID = 'im.flushing.reaction';

/** The collection a reply to a flush (or to another reply) lives in. */
export const REPLY_NSID = 'im.flushing.reply';

/**
 * The collection the fundraiser's running total lives in.
 *
 * Unlike the three above, this is written by exactly one account — the one
 * that runs the site — and read by everybody. It is in the scope for all
 * sessions anyway, because a scope is fixed at authorization time and cannot
 * be requested per account; what stops anyone else's total from being read is
 * that the reader only ever looks in one repo (`ADMIN_DID` in lib/fundraiser),
 * not that other people are unable to write the record in their own.
 *
 * Somebody writing an `im.flushing.fundraiser` record in their own repo is
 * therefore possible and completely inert: nothing in this app reads it.
 */
export const FUNDRAISER_NSID = 'im.flushing.fundraiser';

/**
 * Advertised in the client metadata document and requested at sign-in. These
 * must agree: per the atproto OAuth PAR spec the requested scope has to be a
 * subset of what the metadata advertises, and here it is the same string.
 *
 *   atproto                      identifies the user; grants nothing on its own
 *   repo:im.flushing.right.now   create, update and delete on that collection
 *   repo:im.flushing.reaction    create, update and delete on that collection
 *   repo:im.flushing.reply       create, update and delete on that collection
 *   repo:im.flushing.fundraiser  create, update and delete on that collection
 *
 * Widening this string is a breaking change for sessions already in the wild.
 * An existing session carries the grant it was issued, not the one this
 * constant currently names, so the first reaction written from a session
 * predating this change is refused by the PDS. `api-client.ts` detects that
 * refusal and raises `SCOPE_UPGRADE_REQUIRED`, which the UI turns into a
 * "sign out and back in" prompt — the only way to obtain the wider grant is a
 * fresh authorization.
 *
 * The fundraiser grant is the one addition whose blast radius is nearly zero,
 * and it is worth writing down why. Adding a collection does not invalidate
 * anything an existing session can already do: the three collections above are
 * still in every old grant, so every user keeps flushing, reacting and
 * replying without noticing. The only write that an old session cannot make is
 * one to the new collection, and exactly one account ever makes it. Whoever is
 * signed in as that account signs out and back in once; nobody else is
 * affected, and the consent screen simply enumerates four collections instead
 * of three from here on.
 */
export const SCOPE = `atproto repo:${FLUSHING_NSID} repo:${REACTION_NSID} repo:${REPLY_NSID} repo:${FUNDRAISER_NSID}`;

/**
 * The permission-set form of the string above, not yet in use.
 *
 * `lexicons/im/flushing/authFullClient.json` declares the same four
 * collections with the same three actions on each, so
 *
 *   atproto include:im.flushing.authFullClient
 *
 * grants a session exactly what the constant above grants it. What changes is
 * what the person authorizing reads: a permission set carries a title and a
 * sentence of its own, so the consent screen says "Flushes / Post, edit and
 * delete your own flushes..." instead of enumerating four raw NSIDs. That is
 * the entire benefit, and it is worth having, because four NSIDs is a wall of
 * text that tells a non-developer nothing.
 *
 * Deliberately not swapped in yet, because `include:` is resolved by the
 * authorization server at authorization time, over DNS and then over our PDS.
 * Two things have to be true first: `scripts/publish-lexicons.mjs` has to have
 * written the schema record, and both `_lexicon.flushing.im` and
 * `_lexicon.right.flushing.im` have to resolve to our DID. Until then a
 * session using this string would fail at sign-in.
 *
 * The trade this makes is worth naming. It puts pds.atpota.to in the sign-in
 * path for the first time. Existing sessions are untouched by an outage,
 * since a session carries the grant it was issued rather than re-resolving
 * anything, and the spec has authorization servers cache permission sets for
 * 24 hours stale and 90 days before expiry. But a cold cache during downtime
 * on our PDS is a failed sign-in for a new user, which the four `repo:`
 * grants above can never be.
 *
 * Switching costs nobody a re-authorization, unlike the fundraiser widening
 * described above: every session in the wild keeps the grant it holds, and
 * only new authorizations go through the permission set.
 */
export const PERMISSION_SET_NSID = 'im.flushing.authFullClient';
