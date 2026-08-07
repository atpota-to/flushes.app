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
 *   getRecord     im.flushing.preferences (your settings, on a new device)
 *   putRecord     im.flushing.preferences (your settings, after you change one)
 *   listRecords   im.flushing.donor       (who is marked as a donor, in /admin)
 *   createRecord  im.flushing.donor       (mark somebody as a donor)
 *   deleteRecord  im.flushing.donor       (take that back)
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
 * The collection a fundraiser donor verification lives in.
 *
 * Written by the same one account, on the same terms as the total above, and
 * inert in anybody else's repo for the same reason: `/api/donors` lists this
 * collection out of `ADMIN_DID` and nowhere else.
 *
 * It is the one collection here whose records are a claim about *somebody
 * else*, which the note on preferences below says a repo has no private half
 * to hold. That is not a contradiction, it is the reason for the arrangement:
 * a claim about another person should be public, attributable and revocable,
 * and a signed record in a named repo is all three. What keeps it honest is
 * that nobody can write one about themselves and have this app believe it.
 */
export const DONOR_NSID = 'im.flushing.donor';

/**
 * The collection a user's own settings live in, one record per repo.
 *
 * The only collection here whose contents are of no interest to anybody else.
 * It is in a repo rather than in this app's own storage because a repo is the
 * one place this app can put something that follows a person to their next
 * device without Flushes running a database — which is the whole feature: the
 * palette you pruned on your phone is the palette on your laptop.
 *
 * World-readable, like everything else in a repo, and worth being deliberate
 * about: these records say which emoji somebody switched off and whether they
 * have the sound on, and that is the most this app should ever put there. No
 * blocklists, no muted accounts, nothing that is a claim about another person
 * — a repo has no private half to put those in.
 */
export const PREFERENCES_NSID = 'im.flushing.preferences';

/* -------------------------------------------------------------------------
 * Somebody else's collections
 *
 * The six below are `app.userinput.*`, and this app neither owns nor publishes
 * them. They belong to userinput.app, whose repo carries the schemas and whose
 * domain answers the `_lexicon.userinput.app` lookup that makes the NSIDs
 * resolvable. `/feedback` writes them because the feedback board *is*
 * userinput.app's board — see `lib/feedback.ts` — so a suggestion filed here is
 * the same record as one filed there, and the votes are counted together.
 *
 * They are re-exported from `lib/userinput.ts` rather than declared here: this
 * file is the list of what a session may write, and that file is the model of
 * the lexicon. Only the scope string is decided here.
 *
 * ## Why these are not asked for as a permission set
 *
 * userinput.app publishes `app.userinput.authBasic`, a `permission-set` naming
 * exactly the collections an ordinary user writes, and unlike `im.flushing.
 * authApp` it is *resolvable today*: `_lexicon.userinput.app` has the TXT
 * record that `_lexicon.flushing.im` still does not. So `include:app.userinput.
 * authBasic` would work in principle, and would collapse four lines of the
 * consent screen into one that reads "user input — Start discussions, reply,
 * vote, and edit your own posts."
 *
 * It is not used, for two reasons and neither is permanent. A scope string is
 * fixed at authorization time and this one already has to carry the
 * `im.flushing.*` grants written out, so the set would be mixed with bare
 * `repo:` tokens — a combination that is legal per the spec and is not
 * something this app can currently verify across the authorization servers its
 * users actually sign in to. And `authBasic` includes `app.userinput.edit`,
 * which nothing here writes; asking for a set means asking for all of it. The
 * moment the whole scope can be expressed as sets, this is worth revisiting.
 * ---------------------------------------------------------------------- */

/**
 * The collections a signed-in user writes when they use `/feedback`.
 *
 * Four, and each one is something a person does on a feedback board: file a
 * suggestion, reply to one, vote for one, vote against one. The two directions
 * are separate collections in this lexicon rather than a field on one record —
 * see `VOTE_RKEY_RULE` in lib/userinput for what that buys and what it costs.
 */
export const FEEDBACK_COLLECTIONS = [
  'app.userinput.discussion',
  'app.userinput.reply',
  'app.userinput.upvote',
  'app.userinput.downvote',
] as const;

/**
 * The two more that only the site's account ever writes.
 *
 * `space` is the board itself, created once from /admin. `status` is the
 * board owner saying "planned" or "shipped" or "not doing this" about a
 * suggestion, which is the reply a person who filed one actually wants.
 *
 * They cost every user two lines on the consent screen for writes only one
 * account will ever make — the same trade `im.flushing.fundraiser` and
 * `im.flushing.donor` already make, and the note on `SCOPE` below counts it.
 * The alternative is a board where the owner cannot answer anybody.
 */
export const FEEDBACK_OWNER_COLLECTIONS = [
  'app.userinput.space',
  'app.userinput.status',
] as const;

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
 *   repo:im.flushing.donor       create, update and delete on that collection
 *   repo:im.flushing.preferences create, update and delete on that collection
 *   repo:app.userinput.discussion  ... and the same on four collections of
 *   repo:app.userinput.reply           userinput.app's, which /feedback writes
 *   repo:app.userinput.upvote          because the board it renders is theirs
 *   repo:app.userinput.downvote
 *   repo:app.userinput.space       the board itself; only /admin writes it
 *   repo:app.userinput.status      the owner's answer; only /admin writes it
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
 *
 * The donor grant is the same argument a second time, and the same account
 * pays for it. It is worth noticing that both admin-only collections cost every
 * user a line on the consent screen for a write only one of them will ever
 * make — that is the trade a fixed scope forces, and the alternative (a second
 * client id, with its own metadata document, used only for signing in as the
 * site's account) buys a shorter consent screen for a second OAuth client to
 * keep correct. Two lines is cheaper.
 *
 * The preferences grant is the first addition every user meets, so it is worth
 * being just as explicit about that one. It follows the same rule — nothing an
 * old session can already do stops working — but the write it cannot make is
 * one that everybody eventually makes, so the failure had to be designed for
 * rather than merely tolerated. It is: /settings works entirely from
 * `localStorage`, and syncing is the part that needs the grant. Somebody on an
 * old session changes their settings, sees them apply immediately, and is told
 * once, on the settings page, that signing out and back in is what makes them
 * follow to another device. Nobody is stopped from doing anything, and nobody
 * is signed out by us to make a feature we added work.
 *
 * The six feedback grants are the largest single widening this string has had,
 * and they are the first that name a namespace this app does not own. Both are
 * worth being deliberate about, and the answer to both is the same: the consent
 * screen is now telling the truth about a thing the app genuinely does. Somebody
 * approving Flushes is approving an app that will, if they use `/feedback`,
 * write records in userinput.app's collections — and the honest way to say that
 * is to name them. The alternative, `repo:*` or `transition:generic`, is the
 * thing this file exists to have got away from.
 *
 * Existing sessions are handled the way `/settings` handles a session too old
 * for preferences, and the failure is even softer here. `/feedback` reads
 * without any grant at all, so an old session sees the whole board, every vote
 * count and every reply; the only thing it cannot do is write, and
 * `feedback-client.ts` raises `SCOPE_UPGRADE_REQUIRED` for that, which the page
 * explains in place. Nobody is signed out to make this work.
 */
export const SCOPE = [
  'atproto',
  ...[
    FLUSHING_NSID,
    REACTION_NSID,
    REPLY_NSID,
    FUNDRAISER_NSID,
    DONOR_NSID,
    PREFERENCES_NSID,
    ...FEEDBACK_COLLECTIONS,
    ...FEEDBACK_OWNER_COLLECTIONS,
  ].map((collection) => `repo:${collection}`),
].join(' ');

/**
 * The same permissions under one name, published as a Lexicon.
 *
 * `lexicons/im/flushing/authApp.json` is a `permission-set`: the collections
 * above, minus the two only `/admin` writes, expressed as a bundle an
 * authorization server can resolve by NSID. `scripts/publish-lexicons.mjs`
 * puts it in the brand account's repo alongside the record schemas, and
 * `scopes.test.ts` fails if the two ever disagree about which collections a
 * session writes.
 *
 * `SCOPE` does not use it yet, and cannot until DNS says who `im.flushing`
 * belongs to. A client asks for a set with `include:im.flushing.authApp`, the
 * authorization server resolves that NSID before it can show a consent screen,
 * and resolution starts at a TXT record on `_lexicon.flushing.im` that does
 * not exist. Publishing the set is what makes adding that record worth doing;
 * until it is added, asking for the set would fail sign-in outright, where
 * spelling the grants out works everywhere today. The two authorize identical
 * writes, so nothing is lost by waiting. See the README, under Publishing the
 * lexicons.
 */
export const PERMISSION_SET_NSID = 'im.flushing.authApp';

/**
 * The collections the permission set covers: everything a normal session
 * writes.
 *
 * `im.flushing.fundraiser` and `im.flushing.donor` are left out. Both are
 * written from /admin by the one account that runs the site, and the note on
 * `SCOPE` above counts what they cost: two lines on every user's consent
 * screen for writes only one account will ever make. `SCOPE` pays that,
 * because a scope is fixed at authorization time and the same string has to
 * serve both. A permission set does not have to — it is a description of what
 * the app does, resolved by name, and nothing about the site's own account
 * belongs in it.
 */
export const PERMISSION_SET_COLLECTIONS = [
  FLUSHING_NSID,
  REACTION_NSID,
  REPLY_NSID,
  PREFERENCES_NSID,
] as const;

/**
 * Does a granted scope string cover writes to `collection`?
 *
 * The point of this is to be able to ask the question *before* attempting the
 * write. A session carries the grant it was issued, not the one `SCOPE`
 * currently names, so a session older than the line above cannot write
 * preferences — and the only way anybody found that out was by changing a
 * setting and having the save fail. `OAuthSession.getTokenInfo()` reports the
 * scope the authorization server actually issued, so the app can say so on
 * arrival instead.
 *
 * Matching is per space-separated token, and a token counts if it is the bare
 * `repo:<nsid>` or that followed by `?`. Both spellings exist: this client asks
 * for the bare form, which grants all three actions, but the parameterised form
 * (`repo:<nsid>?action=create`) is equally legal and is what an authorization
 * server echoes back if it chooses to normalise differently. A prefix test
 * without the `?` check would be wrong in the other direction — it would let
 * `repo:im.flushing.right.nowhere` satisfy a query about
 * `im.flushing.right.now`.
 *
 * A narrower grant than we asked for is reported honestly: an
 * `?action=create`-only grant returns true here, because it is a grant on the
 * collection, and this function answers "was this collection named", not "may
 * every action be performed". The write path's own refusal handling is what
 * catches the rest, and no atproto server issues partial action sets today.
 */
export function grantsCollection(granted: string, collection: string): boolean {
  const prefix = `repo:${collection}`;
  return granted
    .split(/\s+/)
    .some((token) => token === prefix || token.startsWith(`${prefix}?`));
}
