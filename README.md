# Flushes

A React/Next.js application that allows users to login with their Bluesky account and set a status update with a custom lexicon schema called `im.flushing.right.now`.

## Features

- Bluesky OAuth authentication
- Custom lexicon schema for status updates
- Emoji selection 
- Responsive design
- Feed of all users' flushing status updates
- Emoji reactions and threaded replies, as records in the user's own repo
- Per-flusher stats: streaks, a contribution graph, achievements and flush buddies

## Tech Stack

- Next.js
- React
- TypeScript
- Bluesky AT Protocol
- Supabase (for feed storage)
- WebSockets (for firehose connection)
- Constellation (backlink index, for reactions and replies)

## Local Development

1. Clone the repository
2. Install dependencies:

```bash
npm install
```

3. Create a `.env.local` file based on `.env.example` and add your Supabase credentials

4. Start the development server:

```bash
npm run dev
```

5. Open [http://localhost:3000](http://localhost:3000) in your browser

6. For the firehose connection (optional, for feed functionality):
   - Set up a Supabase project with the SQL in the `sql/setup.sql` file
   - Run the firehose worker script on a server:

```bash
node scripts/firehose-worker.mjs
```

## Deployment

This application is designed to be deployed on Vercel with the domain `flushing.im`.

For production deployment:

1. Update the OAuth redirect URLs in both code and the Bluesky developer settings
2. Make sure the client metadata file is accessible at `https://flushing.im/oauth-client-metadata.json`
3. Deploy the application to Vercel

## Custom Lexicon Schema

This application uses a custom lexicon schema called `im.flushing.right.now` with the following structure:

```json
{
  "$type": "im.flushing.right.now",
  "text": "String - The status text",
  "emoji": "String - A single emoji character",
  "createdAt": "String - ISO timestamp"
}
```

## Reactions and replies

Two further collections live in `lexicons/im/flushing/`, and both are deliberate
copies of a Bluesky shape rather than new inventions:

- `im.flushing.reaction` is `app.bsky.feed.like` with an emoji added: a
  `com.atproto.repo.strongRef` subject, a single grapheme, a `createdAt`. One
  record per reaction, deleted to take it back.
- `im.flushing.reply` is `app.bsky.feed.post`'s reply shape unchanged —
  `reply.root` and `reply.parent`, both strongRefs, where `root` is always the
  original flush and `parent` is either that flush or another reply.

The point of copying is that the threading rules are then already specified and
already understood by everything that walks an atproto thread — including the
backlink index below, which is queried by JSON path (`.subject.uri`,
`.reply.parent.uri`, `.reply.root.uri`) and so needs the field layout to be the
familiar one.

Reusing `app.bsky.feed.like` itself was the obvious alternative and it does not
work. It is schema-legal to like anything, but the Bluesky AppView only hydrates
likes whose subject is a post, so the counts come back zero — and the reaction
shows up in the user's Likes tab, which is not where a toilet emoji belongs.

Nothing validates a written record against these files at runtime; the lexicons
document the shape, the writers in `src/lib/api-client.ts` construct it by hand.
That gap predates this work and is still open in `TODO.md`.

### Why these are read through Constellation

Flushes themselves are read from the Supabase `flushing_records` table, which is
filled by a firehose consumer maintained *outside this repo*. That is the
constraint everything else follows from: a collection nobody has taught the
consumer about will never appear in that table, and we cannot change ingest to
teach it.

So reactions and replies are read from
[Constellation](https://constellation.microcosm.blue), a network-wide AT Protocol
backlink index, which answers the inverse question we actually have — *given this
at-uri, which records point at it?* — plus a direct `getRecord` against each
author's own PDS to hydrate the record. See `src/lib/constellation.ts` and
`src/lib/pds.ts`; both are server-only and say so at runtime.

The cost is freshness. Constellation lags the firehose by seconds, so the count
immediately after a write is genuinely zero, and a UI that trusted it would show
your own reaction vanishing and reappearing. Every interaction surface therefore
holds optimistic state and does not let a later read overwrite something it just
wrote. For the same reason the client library keeps "zero" and "we could not ask"
strictly apart: a real zero is `0`, every failure is `null`, and the routes
below carry that distinction into their responses.

### The wider OAuth scope, and what it breaks

`SCOPE` in `src/lib/oauth/scopes.ts` now names three collections instead of one:
`repo:im.flushing.right.now`, `repo:im.flushing.reaction`,
`repo:im.flushing.reply`. There is no `repo:im.flushing.*` wildcard, because the
scope grammar matches collections literally and the consent screen should
enumerate exactly what it grants.

A grant is fixed at authorization time. **Sessions created before this change
carry the old flush-only scope, and refreshing them does not widen it** — those
users look signed in and stay signed in right up until their first reaction,
which their PDS refuses. `api-client.ts` detects that refusal and throws
`SCOPE_UPGRADE_REQUIRED` (defined in `src/lib/scope-error.ts`, kept out of
`api-client.ts` so importing the constant does not drag the AT Protocol SDK into
a page bundle), and the UI turns it into a prompt to sign out and back in.

### New routes

The two families fail differently, on purpose.

`/api/flush/interactions`, `/api/flush/reactions` and `/api/flush/replies` read
Constellation. They **always answer 200 with the contracted shape** plus an
`indexAvailable` boolean, so a client parses one body instead of branching on
status codes, and an empty list accompanied by `indexAvailable: false` reads as
"we failed to ask" rather than "nothing is there". A third party having a bad
minute is not our server error, and a client holding optimistic state must not
discard it over one unanswered request. Those responses are sent `no-store` so a
momentary outage is not cached at the CDN for the route's `s-maxage`. A malformed
request is still a 400 with `{ error }` — that is the caller's bug, not an
outage.

`/api/flushes/profile-stats` and `/api/flushes/ordinals` read our own database.
An RPC failure there is a real server error and surfaces as `500 { error }`, with
no `indexAvailable` field to consult, so callers must check `res.ok` before
parsing. `profile-stats` returns `ProfileStats` unwrapped at the top level; the
other four routes all wrap their payload in a key.

One trap worth naming, because the home page calls both from the same loop:
`/api/flush/interactions` takes a **repeated** `uri` parameter, while
`/api/flushes/ordinals` takes a **single comma-separated** `uris`. Both cap at 25.

Also new: `/flush/[handle]/[rkey]`, a server-rendered permalink for a single
flush carrying its reactions and reply thread, with `opengraph-image.tsx` routes
for both it and `/profile/[handle]` so a shared link unfurls with the flush or
the flusher's totals rather than the generic card.

### New aggregates in Postgres

Three functions, all reusing the `base` CTE that `get_flushing_stats()` already
used to sanitise `created_at` against `indexed_at` — one live row claims the year
1 AD, and untreated it stretches every date span in the app.

- `get_flusher_profile_stats(p_did)` returns everything the profile page needs in
  one round trip: per-day counts for the last 371 days, current and longest
  streak (gaps-and-islands over the distinct flush dates), 24-bucket hour and
  7-bucket weekday histograms in UTC, an emoji tally, and "flush buddies" — a
  self-join finding other DIDs who flushed within five minutes of this one at
  least twice.
- `get_flush_ordinals(p_uris)` returns each flush's 1-based position among its
  own author's flushes, in a single windowed scan. That number is what the
  milestone badges on the feed and the permalink are computed from.
- `get_flushing_stats()` gained one key, `emojiTrends`: each emoji's use in the
  last 30 days against the 30 before, with a null percentage where there is no
  baseline to divide by.

## License

MIT