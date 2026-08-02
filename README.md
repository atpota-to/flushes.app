# Flushes

The decentralized toilet. Post what you're doing in the bathroom; it gets
written to your own AT Protocol repository as an `im.flushing.right.now`
record, not to a database this app owns.

Live at [flushes.app](https://flushes.app).

## What makes it a protocol app rather than a website

Your flushes are records in your repo. Delete your account here and they
persist; delete them from your repo and every index that mirrored them sees
the deletion on the firehose. The app holds no copy it can refuse to give up.

That shapes the architecture more than it sounds like it should:

**Writes never touch this server.** `src/lib/api-client.ts` builds an
`@atproto/api` Agent from the OAuth session and calls `createRecord`,
`putRecord` or `deleteRecord` against the user's own PDS. There is no write
endpoint in this codebase to attack, rate-limit, or take down.

**Reads come from an index, and the index is not authoritative.** A global
feed can't be assembled by asking 230 personal servers for their recent
records, so `flushing_records` in Supabase mirrors what comes off the
firehose. The app treats every row in it as untrusted input, because this
codebase does not control the write path. `created_at`, for instance, is
copied from the record body, which is whatever the author's client wrote:
one live row claims the year 1 AD. `get_flushing_stats()` falls back to
`indexed_at` when a claimed timestamp is more than a year before or a day
after the row was actually indexed.

**The browser subscribes to the firehose itself.** `src/lib/jetstream.ts`
opens a Jetstream WebSocket in the visitor's tab, so new flushes appear
without polling and without costing this deployment anything. It's layered
on top of the initial HTTP fetch, and it persists nothing.

## Where the data in the feed comes from

This repo does not ingest the firehose. Records reach `flushing_records`
through a shared AT Protocol consumer maintained outside this project, which
feeds several apps from one subscription. Flushes only reads that table.

Two things follow from that, both easy to get wrong:

Ingest-side fixes belong in the consumer. A `scripts/firehose-worker.mjs`
used to sit in this repo and looked like it did the job; it had no deploy
configuration anywhere and never ran. It was deleted rather than left to
mislead the next reader.

Anything the app needs to be true of a row, it has to enforce on read. The
banned-word filter, the emoji allowlist and the timestamp sanity check all
run on the way out, not the way in.

## Running it locally

Node 20.19 or newer, per the `engines` pin in `package.json`. Next 14 itself
only needs 18.17; the higher floor is a deliberate choice, not a hard
dependency of any code here.

```bash
npm install
npm run dev
```

Two environment variables, both read only by server-side route handlers:

| Variable | Used for |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Reading `flushing_records`; RLS is on and the anon key returns nothing |

The `NEXT_PUBLIC_` prefix on the first is a misnomer worth fixing: nothing in
the browser bundle reads it. Renaming it means updating the Vercel project
settings at the same time, so it has been left alone for now.

Sign-in works on localhost without a tunnel. The OAuth client uses the
loopback client ID the atproto spec provides for `127.0.0.1`, so no
publicly-reachable metadata document is needed in development. Use the IP
rather than the `localhost` hostname; `@atproto/oauth-client-browser` will
redirect you if you don't.

Checks, all of which run in CI on pushes to `main` and on every pull request:

```bash
npm run typecheck   # tsc --noEmit
npm run lint        # next lint
npm run build
```

## The lexicon

`lexicons/im/flushing/right/now.json` defines `im.flushing.right.now`. Three
required fields, keyed by TID so the PDS assigns the record key:

```json
{
  "$type": "im.flushing.right.now",
  "text": "is thinking about the void",
  "emoji": "🚽",
  "createdAt": "2026-08-02T02:04:18.234Z"
}
```

`text` is capped at 236 bytes and 59 graphemes. `emoji` is one grapheme, and
the app additionally restricts it to a 28-emoji allowlist in
`src/lib/flush-emoji.ts`. Nothing validates records against this file at
runtime yet; the writers in `api-client.ts` build the object by hand.

Because the collection is public, anything can read these records without
asking this app. That is the point.

## OAuth

Flushes asks for `atproto repo:im.flushing.right.now`, which grants create,
update and delete on that one collection and nothing else. It cannot read or
write `app.bsky.feed.post`, `app.bsky.graph.block`, or any other part of the
repo. The consent screen at the user's own server shows exactly that.

Client metadata is generated per request from the Host header by
`src/app/oauth-client-metadata.json/route.ts`, so preview deployments get a
`client_id` matching the origin they're actually served from. Allowed hosts
are `flushes.app`, `www.flushes.app`, and any `*.vercel.app` subdomain.

## Deployment

Vercel, at `flushes.app`. Most of the app is statically prerendered, including
`/api/bluesky/stats`, which revalidates every five minutes rather than
recomputing per visitor. Four routes are server-rendered on demand:
`/profile/[handle]`, `/api/bluesky/feed-simple`, `/api/bluesky/profile`, and
`/oauth-client-metadata.json` (which reads the Host header).

Nothing about the ingest pipeline deploys from here.

## Repo layout

```
src/app/                    routes; /api/bluesky/* are the read endpoints
src/lib/oauth/              client, scopes, and the shared redirect constant
src/lib/api-client.ts       the only code that writes to a PDS
src/lib/jetstream.ts        browser firehose client
src/lib/fetch-json.ts       every HTTP read, with cancellation
lexicons/                   im.flushing.right.now
```

`AUDIT.md` records a full review of this codebase, including the parts that
were wrong. `TODO.md` tracks what remains.

## License

The intent is MIT, but no `LICENSE` file has been committed, so no grant has
actually been made. Adding one would fix that.
