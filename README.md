# Flushes

The Internet's Bathroom. Post what you're doing in the bathroom; it gets
written to your own AT Protocol repository as an `im.flushing.right.now`
record, not to a database this app owns.

It also raises money for The Trevor Project, a suicide prevention and crisis
intervention nonprofit for LGBTQ+ young people; see
[The fundraiser](#the-fundraiser).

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
content filter, the emoji allowlist and the timestamp sanity check all
run on the way out, not the way in.

The content filter is `obscenity` plus a local policy layer in
`src/lib/content-filter.ts`. It has two tiers: hate speech and spam are hidden
from every surface, ordinary profanity renders with the word asterisked. The
write path is stricter than the read path and rejects both — a person at a
compose box can rewrite a sentence, where deleting a stranger's already-public
record after the fact only makes it vanish with no explanation.

## The fundraiser

Flushes raises money for The Trevor Project at
[give.thetrevorproject.org/flushes](https://give.thetrevorproject.org/flushes).

The subject of the appeal is bathroom bills: laws dictating which public
restroom a person is allowed to use, typically the one matching the sex on their
birth certificate rather than the one matching who they are. `/donate` makes the
argument and carries the counted figures behind it, each cited to the study it
came from and annotated with what that study did and did not measure. `/about`
gives it two sentences and a link here. The argument itself is four short
sentences, and they live in `STATEMENT_LEAD`, `STATEMENT_WHY` and `ASK` rather
than on any page, so no surface can restate it slightly differently.

No money passes through this app. `/donate` is the only page that links out to
the charity's platform and the giving happens there, so there is no payment
handling here, no charitable-solicitation registration, and no question about
where the money went, because it never touched this deployment.

`src/lib/fundraiser.ts` holds the campaign's facts and every line of its copy,
read by the home masthead, `/donate`, `/about`, `/stats`, the line that appears
after your first flush, the bar and buttons that carry the ask, and the site's
own share card. Four rules hold across all of them, and the reasoning for each
sits on the constant it belongs to: the register stays plain, because Flushes is
silly and the ask is not; no puns and no bathroom humour; no guilt; and one ask
per surface. The
buttons name the charity instead of reading a bare "Donate", which on a site's
own page means "give money to this site" to everybody who has ever seen one. The
footer is the one deliberate exception, where the label is a signpost rather
than a pitch.

The masthead's stance line, `ALL_GENDER_LINE`, is the one piece of this that is
neither an ask nor a link. It sits under the tagline and on the share card, and
it is what makes the bar beneath it make sense to somebody who never clicks
anything.

### The running total, and its two sources

The total was a constant in that file once, which meant that every gift that
landed took a commit and a deploy before the site would say so. Two sources
answer it now, tried in this order:

1. **Live.** `FUNDRAISER_API_URL` is the same unauthenticated endpoint the
   public fundraiser page calls to draw its own progress bar, served from the
   charity's own white-labelled domain. It returns `total_raised`, `goal` and
   `currency_code`, which is exactly what this app prints. It is undocumented
   and unpromised, so every read is behind a timeout, every field is checked,
   and a page reporting anything other than USD is refused rather than rendered
   with a dollar sign in front of it.
2. **The record.** `im.flushing.fundraiser`, rkey `self`, in the repo of the
   account that runs the site (`did:plc:omyqslmybfah7a5shue7hnqz`, published by
   hand through `/admin`). It is the floor under the live read, so the endpoint
   above changing shape costs a figure a few days old rather than the bar
   disappearing. It is also the override: turning the live read off is one line
   in `FUNDRAISER_API_URL`, and the record takes over immediately.

Both are transcriptions of a total the charity holds. Neither is a ledger.

That record, and the donor records below, are why the OAuth scope names two
collections that only one account will ever write. Every session carries both
grants because a scope is fixed at authorization time and cannot be asked for
per account; what keeps anyone else's total out of the site is that the reader
only ever looks in one DID. Anybody can write an `im.flushing.fundraiser` record
into their own repo, and nothing here would ever read it.

`/admin` is the entire admin surface — the form below and the donor list after
it — and its gate is a UI gate and nothing else. Every write goes to the
signer's own repo, so a person who edited the check out of the console would
gain records that nothing reads. There is no admin password on this site to
leak, because there is no admin account, only an atproto account the site
happens to read from.

`/api/fundraiser/total` serves both sources. Absent, unreachable and malformed
all answer `200` with `total: null`, because to a caller they mean the same
thing, and a 5xx would be a broken masthead over a decoration. The route is
`force-dynamic` rather than `revalidate = 300`, and the difference is
load-bearing: the live read is a `no-store` fetch, which a prerender is not
allowed to make, so the build-time attempt threw, the catch swallowed it, and
the answer baked into the build was the fallback record. It looked like it
worked, which is the bad kind of wrong.

### Donor verifications

`im.flushing.donor` is a statement by the account that runs the site that a
named account gave to the fundraiser: one record per person, a `subject` DID, an
optional `handle` as a label, a `createdAt`. It is `app.bsky.graph.verification`
with the subject changed — one repo asserting something about another account,
publicly, where anybody can go and read the record — because on a network with
no server in the middle that is the only way to say "this account is that
thing".

Someone marked wears a 💜 sticker on their flushes, on the same five hashed
slots the milestone stickers use, and a badge on their profile. A flush that is
both a milestone and a donor's wears two, and `secondStickerPlacementFor` in
`src/lib/sticker-placement.ts` puts the second on the opposite edge of the card
— two labels drawn independently from five slots overlap about a third of the
time, and avoiding the same *slot* is not enough when three of the five hang off
the same edge.

They are also thanked by name, in four places, all of them the same
`DonorThanks` component with a different number of people in it. Two of those
are a short row at the foot of the fundraiser bar — inside the card, under the
donate button, centred like everything else in it, on the home masthead and on
/donate. `FundraiserBar` draws it when it is given a `donorsHref` and not
otherwise, which is why /stats and the navigation panel carry the same bar
without one. The other two are the full list, in a section on /donate and on
/about.

The short rows are capped at four with a "+2 more" that goes to the full list
rather than to the fundraiser — a thank-you that turns into a second ask is not
a thank-you, and every one of those surfaces has already spent its one ask on
the control above. Four rather than five because five name chips fill the bar's
34rem line exactly and left the counter on a row by itself.

**The order is shuffled per page load**, which is why the cap does not quietly
pick favourites: with six marked and four shown, any fixed order leaves the same
two people off the home page forever. The shuffle is in `useDonors` — once, when
the response lands, so it is one order per load shared by every surface on the
page rather than something a component redraws on each render. Nothing shuffles
on the server: `getServerSnapshot` is the loading state through hydration, so a
random order can never be what makes the two renders disagree. The route still
answers newest first, because that is a fact about the records and its response
is cached for everybody.

The heading over the full list is followed by a sentence thanking everybody who
gave, public or anonymous — not everybody on the list. That line is
load-bearing: this app cannot know who donated, plenty of people gave without
any of it reaching a record here, and without the sentence a wall of six names
implies a fundraiser with six donors. It deliberately does not say the people
named asked to be named; that is the rule `/admin` holds itself to when it
writes a record, and it is not a claim to make on somebody else's behalf in
public.

**Where the fact comes from is the whole design.** This app never learns who
donated: the boundary is in the header of `src/lib/donations.ts` and it did not
move for this. A record exists because a person said they gave and asked to be
credited, so the copy on the badge names Flushes as the one making the claim
rather than presenting it as something certified, `/admin` states the consent
rule beside the control, and removing a record is one click and a confirmation.
The picker on that screen has no free-text field: a donor is recorded against a
DID chosen out of the directory, so no handle typed one character wrong can
become a public claim about a stranger.

**There is no table for this, and that is deliberate.** Every other index this
app reads is filled by the shared consumer described above, because those
collections are written by hundreds of accounts to hundreds of servers. This one
is written by one account to one server, which is a `listRecords` call:
`/api/donors` makes it and caches for five minutes at the edge. A Postgres
mirror would be a copy this repo cannot write, could only ever be staler than
the record it copied, and would fail by leaving a badge on somebody who had
since been unmarked — the same lesson as the deleted
`scripts/firehose-worker.mjs`.

That route answers two questions at once. `dids` is the set behind the badge and
the sticker, where membership is the whole question. `donors` is the same people
with a handle, a display name and an avatar, newest first, for the surfaces that
name them — hydrated from the AppView server-side, so the profile lookup happens
once per cache window for the whole site rather than once per visitor, and only
four fields of a profile survive `projectProfile` in `src/lib/pds.ts`.

The browser fetches that response once per page load and shares it (`src/lib/
useDonors.ts`), so a feed row answers "is this author a donor" without touching
the network — a request per row is the shape the batch routes exist to prevent.

### Donation rows, and why they are switched off

The feed used to carry a row per donation among the flushes, read from a donor
list on the fundraiser's platform. `DONATIONS_ENABLED` in
`src/lib/donations.ts` is `false`, and the route that made the request is
deleted rather than disabled.

That is not a change of mind about the feature. The endpoint behind those rows
is documented at developers.gofundme.com/pro/docs as requiring OAuth2 and as
accessible to admins only. It answers without credentials because the
white-label donation domain proxies it that way, and in that state it hands out
donor names and email addresses to anyone who asks. So it was never a public
endpoint being read politely; it was an access-control failure on somebody
else's server, and this app discarding the personal fields on arrival does not
change what the request itself was. It has been reported to GoFundMe and to The
Trevor Project.

Everything except the request survives, and `donations.test.ts` still exercises
it: the parsing, the handle extraction, the comment tidying, the row component,
the feed merge, and `projectDonation()`, which names the five fields this app is
willing to hold and builds a fresh object out of them rather than spreading the
upstream row. Setting the flag to `true` on its own does nothing useful, because
the fetch target went with the route. Turning the feature back on takes three
things: a source that is meant to be read by us, a server-side route to hold the
credential if it is the OAuth path, and the `/donate` copy that asked donors to
put their handle in the donation comment, which was removed along with the
feature.

## Running it locally

Node 20.19 or newer, per the `engines` pin in `package.json`. Next 16 needs
20.9; the slightly higher floor here is a deliberate choice, not a hard
dependency of any code.

```bash
npm install
npm run dev
```

Three environment variables, all read only by server-side route handlers:

| Variable | Used for |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SECRET_KEY` | Reading `flushing_records`; RLS is on and the publishable key returns nothing. A secret key (`sb_secret_...`). The older `SUPABASE_SERVICE_ROLE_KEY` (legacy service_role JWT) is still read when this is unset |
| `SITE_ORIGIN` | Which origin this deployment is. Optional; see [Domains](#domains) |

The `NEXT_PUBLIC_` prefix on the first is a misnomer worth fixing: nothing in
the browser bundle reads it. Renaming it means updating the Vercel project
settings at the same time, so it has been left alone for now.

A fourth is read at build time rather than by a route, and only on production
deploys: `LEXICON_PUBLISH_APP_PASSWORD`, which publishes `lexicons/` to the
brand account's repo. Unset, the build skips that step and says so, which is
what happens locally and in every fork. See
[Publishing the lexicons](#publishing-the-lexicons).

Sign-in works on localhost without a tunnel. The OAuth client uses the
loopback client ID the atproto spec provides for `127.0.0.1`, so no
publicly-reachable metadata document is needed in development. Use the IP
rather than the `localhost` hostname; `@atproto/oauth-client-browser` will
redirect you if you don't.

Checks, all of which run in CI on pushes to `main` and on every pull request:

```bash
npm run typecheck   # tsc --noEmit
npm run lint        # eslint .
npm test            # vitest run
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
the app additionally restricts it to a 30-emoji allowlist in
`src/lib/flush-emoji.ts`. Nothing validates records against this file at
runtime yet; the writers in `api-client.ts` build the object by hand.

Because the collection is public, anything can read these records without
asking this app. That is the point.

## Reactions and replies

Five further collections live in `lexicons/im/flushing/`. Two of them carry
interactions, and both are deliberate copies of a Bluesky shape rather than new
inventions:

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

The third and fourth, `im.flushing.fundraiser` and `im.flushing.donor`, are not
interactions and are written by one account rather than by everybody. Both are
covered under [The fundraiser](#the-fundraiser).

The fifth, `im.flushing.preferences`, is the one collection whose contents are
of no interest to anybody but its author: one record at rkey `self` holding that
person's settings — which emoji each picker offers, whether each picker opens on
a random one, the two swipe reactions, the theme and the sound. It is in a repo
rather than in this app's own storage because that is what makes settings follow
somebody to their next device without Flushes running a database for it.

Two consequences worth stating outright. It is world-readable, like everything
else in a repo, which bounds what belongs in it: emoji preferences and a theme,
never a blocklist or a muted account — a repo has no private half to put those
in. And the app does not depend on it: `localStorage` is what every render
actually reads, the record is the copy that travels, and a signed-out visitor
has working settings that simply stay on the one device. See `src/lib/
preferences.ts` for the record's rules and `src/lib/preferences-context.tsx` for
how the three copies are kept in step (last write wins, on a client-declared
`updatedAt`; deliberately no field-level merge).

The record stores which emoji to *hide* rather than which to show, and that is
load-bearing rather than a coin flip: an allowlist written today would pin the
palette as it is today, so every emoji added later would arrive already switched
off for everyone holding a record — and switched off invisibly, because nothing
in the record would say it was written before that emoji existed.

A seventh file in that directory, `im.flushing.authApp`, defines no record at
all: it is a `permission-set`, the OAuth scope this app asks for expressed as
one resolvable name. See [The permission set](#the-permission-set).

Nothing validates a written record against these files at runtime; the lexicons
document the shape, the writers in `src/lib/api-client.ts` construct it by hand.
That gap predates this work and is still open in `TODO.md`. All seven are
published to the network as `com.atproto.lexicon.schema` records, which is
[its own section](#publishing-the-lexicons).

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

## The feedback board

`/feedback` is where people ask for things, and it is the first surface in this
app built on a lexicon Flushes does not own.

`app.userinput.*` belongs to [userinput.app](https://userinput.app), whose repo
carries the schemas as `com.atproto.lexicon.schema` records and whose domain
answers the `_lexicon.userinput.app` TXT lookup that makes the NSIDs resolvable.
A suggestion filed here is an `app.userinput.discussion` record in the author's
own repository pointing at an `app.userinput.space` record in the Flushes
account's — which is exactly what a suggestion filed on userinput.app is. So the
board has two front doors onto one set of records: post on either side, and the
votes, replies and statuses are the same records counted by the same index.

That is the whole argument for not minting `im.flushing.suggestion`. A feedback
board is not a thing this app is about; it is plumbing every app needs, and the
version that already has a client, a schema and an index is worth more than the
version that is ours.

Four other pages point at it, each from the moment somebody is most likely to
want it: `/about` under "Bugs and ideas", `/shortcut` beside the download
(the shortcut runs on a phone and an iOS version nobody here can see, so a
broken one has nowhere else to be reported), `/settings` under the last
footnote (a settings page is where somebody finds out the switch they wanted is
missing, and that is the only moment they know which switch it was), and the
footer on every page, as a text link beside the donate pill rather than a second
pill.

### Where each part of a board comes from

Three sources, each asked the question it is actually authoritative for:

| Thing | Read from | Why not somewhere else |
| --- | --- | --- |
| The space, and the owner's statuses and hides | the Flushes account's own PDS, via `listRecords` | These are claims *by* this site about its own board, so they come from the repo that makes them. One listing answers for the whole board where an index would be one request per row. |
| Which discussions and replies point where | [Constellation](https://constellation.microcosm.blue) | Nothing else knows. The records live in strangers' repos and no listing of ours covers them. |
| What those records say | [Slingshot](https://slingshot.microcosm.blue) | A firehose-fed record cache, so hydrating 25 discussions by 25 authors is 25 requests to one server that expects them rather than 25 to servers that do not. It also drops deleted records quickly, which matters on a board where withdrawing a suggestion should make it leave. |
| Who wrote them | the public AppView, `app.bsky.actor.getProfiles` | The same verified handles the rest of the app renders. |

`src/lib/microcosm.ts` is the client for the middle two and is a tenth the size
of `src/lib/pds.ts`, because there are exactly two hosts and no caller can
influence which one is contacted — so there is no address-safety section, since
there is no address to make safe. `src/lib/feedback-server.ts` is the assembly.

Neither index is authoritative and both are treated as caches: every record body
is `unknown` until `src/lib/userinput.ts` checks it, and `indexAvailable` carries
"we could not ask" separately from "there is nothing there", exactly as the
interaction routes do.

### Counting, and the rkey trick

Votes are counted as **distinct DIDs**, not records. The lexicon already makes a
second vote from the same account overwrite the first — a vote record's key *is
its subject's key*, so casting is a `putRecord` and pressing the button twice
writes the same record twice — but that is a promise a well-behaved client
makes, and this is not a well-behaved network. Counting accounts means a repo
full of hand-written upvotes at different rkeys is worth one vote, which is what
it is.

Upvote and downvote are separate collections, so the rkey rule does not stop
somebody holding both. `castVote` writes one and deletes the other, in that
order: if the second step fails, the user holds two votes that net to zero and
is visibly wrong on the next load, where the other order leaves them holding
none and looks exactly like a vote that silently did not happen.

### The content gate is the read path

A discussion is arbitrary text written by an arbitrary person into their own
repository, and there is no write path in this codebase it has to come through —
anyone can write the identical record with `curl`, or on userinput.app, and
Constellation will index it. So `moderateText` runs in `toBoardItem` and in the
thread route, on the way out, with the same two tiers as every other read path:
hate speech and spam drop the record, ordinary profanity renders asterisked.
`src/lib/feedback-client.ts` deliberately does not filter, for the same reason
`createReply` does not.

### Opening the board

There is no board until the Flushes account writes an `app.userinput.space`
record, and until then `/feedback` says so rather than showing an empty list.
`/admin` has the form. Nothing else has to happen: the page finds the space by
listing that account's repo, taking the oldest record if there is somehow more
than one, so there is no environment variable and no deploy between creating the
board and it appearing.

Answering is the other half of `/admin`. An `app.userinput.status` — planned,
shipped, not doing this — is a public claim about somebody else's suggestion, so
the panel is arranged the way the donor list is, with the note field beside the
state every time: a state on its own is an answer with the reason removed.
Statuses are appended rather than replaced, so the panel writes history and
never rewrites it; the board reads the newest and the rest stay in the repo.

## Publishing the lexicons

A schema file in this repo is documentation until somebody puts it somewhere
addressable, so every file in `lexicons/` is also published into the
`flushes.app` account's repo as a `com.atproto.lexicon.schema` record, at a
record key that is the NSID itself:

```
at://did:plc:omyqslmybfah7a5shue7hnqz/com.atproto.lexicon.schema/im.flushing.reaction
```

Anything that wants to know what shape a Flushes record has can read that,
rather than cloning this repo or trusting a copy pasted into a gist. The whole
set is browsable at
[aturi.to](https://aturi.to/explore/flushes.app/com.atproto.lexicon.schema).

`scripts/publish-lexicons.mjs` keeps the two in step. It runs from `npm run
build`, so a deploy that changes a schema publishes it, and it can be run by
hand:

```bash
npm run publish-lexicons -- --dry-run   # diff the tree against the live repo
npm run publish-lexicons                # write the difference
```

Four things about it are deliberate:

- **Only production Vercel deploys publish.** A preview build would otherwise
  overwrite the live schemas with whatever is being tried out on that branch.
  `VERCEL_ENV` decides; `--force` overrides it for a run by hand.
- **A record is only written when it changed.** The comparison sorts object
  keys first, because the round-trip through CBOR does not preserve their
  order, and a byte comparison would rewrite all seven records on every deploy.
- **Deletion is bounded to `im.flushing`.** A file removed from the tree gets
  its record deleted, but a record in that collection under any other namespace
  is named in the log and left alone. That account's repo is not this script's
  alone to sweep.
- **A failure does not fail the deploy.** The build passes `--soft`, which logs
  the error and exits 0. A schema that did not publish is worth shouting about
  in the build log and is not worth taking the site down for. Run by hand, the
  script exits non-zero as usual.

Publishing needs an app password for the brand account, which is the only new
secret:

| Variable | Used for |
|---|---|
| `LEXICON_PUBLISH_APP_PASSWORD` | An app password for the publishing account. Unset means the build skips publishing, which is what every fork and every local build does |
| `LEXICON_PUBLISH_IDENTIFIER` | Who to publish as. Optional; defaults to `flushes.app` |
| `LEXICON_PUBLISH_PDS` | Skip identity resolution and use this host. Optional, for testing against a scratch PDS |

`--dry-run` needs none of them: listing what is published is a public read, so
anybody can check the live schemas against this tree.

### The DNS records this still needs

Publishing puts the schemas in a repo. It does not by itself make them
*authoritative*, because a resolver finds the authority for an NSID through
DNS: reverse the NSID minus its last segment, and look for a TXT record at
`_lexicon.` plus that. Two are needed here, and neither exists yet:

| Name | Value | Covers |
|---|---|---|
| `_lexicon.flushing.im` | `did=did:plc:omyqslmybfah7a5shue7hnqz` | `im.flushing.reaction`, `.reply`, `.preferences`, `.fundraiser`, `.donor`, `.authApp` |
| `_lexicon.right.flushing.im` | `did=did:plc:omyqslmybfah7a5shue7hnqz` | `im.flushing.right.now` |

The second is not redundant. Resolution does not walk up the tree, so
`im.flushing.right.now` has an authority domain of `right.flushing.im` and gets
no answer from the record one level up. `flushing.im` is registered and on
Namecheap's nameservers, so both are two TXT records away.

### The permission set

`im.flushing.authApp` is the one lexicon here that describes no record. It is a
`permission-set`: one named bundle of the four collections a session writes,
which an authorization server can resolve instead of the client spelling out
four `repo:` grants.

`im.flushing.fundraiser` and `im.flushing.donor` are deliberately not in it.
Both are written from `/admin` by the single account that runs the site, and
listing them would put two collections on every user's consent screen that
nobody but that account will ever write. `SCOPE` carries them anyway, and has
to: a scope is fixed at authorization time and cannot be asked for per account,
so the same string serves both the site's account and everybody else's. A
permission set is under no such constraint. It is a description of what the app
does, resolved by name, and nothing about the site's own account belongs in it.

`SCOPE` in `src/lib/oauth/scopes.ts` still asks for the six `repo:` grants
individually rather than `include:im.flushing.authApp`, and has to until the
DNS above exists: resolving the set is the authorization server's job, it
resolves by NSID, and an NSID with no `_lexicon` record resolves to nothing.
Switching first would break sign-in for everyone rather than degrade it.
Nothing is lost by waiting, because the two spellings authorize the same
writes; what the set buys is a consent screen that names the app instead of
enumerating its storage.

## OAuth

Flushes asks for `atproto repo:im.flushing.right.now`,
`repo:im.flushing.reaction`, `repo:im.flushing.reply`,
`repo:im.flushing.fundraiser` and `repo:im.flushing.preferences`: create, update
and delete on those five collections and nothing else. It cannot read or write
`app.bsky.feed.post`, `app.bsky.graph.block`, or any other part of the repo.
Each collection is its own grant: `RepoPermission.matches()` requires the
collection to be named literally, and this app never asks for `*`. The consent
screen at the user's own server shows exactly that.

Client metadata is generated per request from the Host header by
`src/app/oauth-client-metadata.json/route.ts`, so staging and preview
deployments get a `client_id` matching the origin they're actually served from.
The allowlist that bounds what a Host header may claim is `isAllowedHost` in
`src/lib/site-url.ts` — see [Domains](#domains) below.

### Signing in versus getting an account

`/login` has two faces and one code path. Signing in resolves a handle or a DID
to its PDS; getting an account skips resolution and hands `signIn()` a server's
base URL instead — a PDS or entryway URL is the third identifier the OAuth
client accepts, and `OAuthResolver.resolve` routes anything matching
`^https?://` to the service directly. There is no account yet, so no
`login_hint` goes out and the server shows its own sign-in-or-register page.
Whoever comes back is authorized like anybody who typed a handle: same
`/auth/callback`, same scope, same session.

Flushes therefore never creates an account, and could not: registration belongs
to the PDS, behind its own terms and anti-abuse checks. All this app contributes
is the list of servers to choose between, in `src/lib/pds-hosts.ts`. Adding one
is a single entry and needs no other change — it only has to be a real PDS or
entryway with open registration that speaks OAuth. Anyone running their own can
skip the list entirely and sign in with its address in the handle field, which
is the same call with the same result.

### The wider OAuth scope, and what it breaks

`SCOPE` in `src/lib/oauth/scopes.ts` is now ten tokens instead of one:

```
atproto
repo:im.flushing.right.now  repo:im.flushing.reaction  repo:im.flushing.reply
repo:im.flushing.fundraiser repo:im.flushing.donor     repo:im.flushing.preferences
include:app.userinput.authBasic
repo:app.userinput.space    repo:app.userinput.status
```

There is no wildcard anywhere. The scope grammar matches collections literally,
and the consent screen should enumerate exactly what it grants.

A grant is fixed at authorization time. **Sessions created before this change
carry the old flush-only scope, and refreshing them does not widen it** — those
users look signed in and stay signed in right up until their first reaction,
which their PDS refuses. `api-client.ts` detects that refusal and throws
`SCOPE_UPGRADE_REQUIRED` (defined in `src/lib/scope-error.ts`, kept out of
`api-client.ts` so importing the constant does not drag the AT Protocol SDK into
a page bundle), and the UI turns it into a prompt to sign out and back in.

The two admin-only collections were the cheap ones to add, and it is worth
writing down why. Widening the string does not take anything away from a grant
already issued: the three collections above are still in every old one, so
everybody keeps flushing, reacting and replying without noticing. The only
writes an old session cannot make are to `im.flushing.fundraiser` and
`im.flushing.donor`, and exactly one account ever makes either. That account
signs out and back in once per addition; nobody else is affected.

Both do cost every user a line on the consent screen for a write they will never
make, which is the trade a fixed scope forces. The alternative — a second OAuth
client, with its own metadata document, used only for signing in as the site's
account — buys a shorter consent screen at the price of a second client to keep
correct. Two lines is cheaper.

`im.flushing.preferences` is the one addition every user meets, and it is
designed for the failure rather than merely tolerating it: `/settings` works
entirely from `localStorage`, so somebody on an old session sees their settings
apply immediately and is told once, on that page, that signing out and back in
is what makes them follow to another device.

The six `app.userinput.*` grants are the largest single widening this string has
had and the first that name a namespace this app does not own. Both are worth
being deliberate about and the answer to both is the same: the consent screen is
now telling the truth about something the app genuinely does. Somebody approving
Flushes is approving an app that will, if they use `/feedback`, write records in
userinput.app's collections, and the honest way to say that is to name them —
the alternative, `repo:*` or `transition:generic`, is the thing this file exists
to have got away from.

The failure is softer here than it was for preferences. `/feedback` reads with no
grant at all, so an old session sees the whole board, every vote count and every
reply; the only thing it cannot do is write, and the page offers **reauthorize**
rather than sign-out-and-back-in — one trip to the user's own server for the
account already signed in, which `AuthContext.reauthorize` has done since
`/settings` needed it.

The user half of the board is asked for as a **permission set** rather than as
four `repo:` grants. `app.userinput.authBasic` is published by userinput.app and
names exactly the collections an ordinary person writes on a board of theirs, so
the consent screen renders one line carrying the lexicon author's own
description — "user input — Start discussions, reply, vote, and edit your own
posts" — instead of four NSIDs a reader has to assemble that sentence out of.

Unlike `im.flushing.authApp` it is *resolvable today*: an authorization server
resolves an `include:` NSID before it can draw a consent screen, resolution
starts at a TXT record on `_lexicon.<authority>`, and `_lexicon.userinput.app`
has one where `_lexicon.flushing.im` still does not. This is not a guess about
whether the syntax works — userinput.app's own client metadata requests
`atproto`, then `include:app.userinput.authFull`, then a blob grant, which is the
same syntax, namespace and mixing of a set with other token types in production.

Two costs, both deliberate. `authBasic` covers `app.userinput.edit`, which
nothing here writes — asking for a set means asking for all of it, and the
collection in question is a sidecar revision of your own suggestion. And
`grantsCollection` cannot see through a set: resolving an NSID is a DNS lookup
and two HTTP requests, and that function is a synchronous predicate on a render
path, so it answers `false` for all four. Its one caller asks about
`im.flushing.preferences`, a literal `repo:` token, and the write path's own
refusal handling covers the rest.

The set is close to a feature rather than a compromise. The *lexicon's* author
decides what it contains, so when editing arrives — here or on userinput.app —
nobody has to reauthorize to get it. A scope is fixed at authorization time, and
every collection this file has ever added has cost somebody a trip back to their
own server.

`app.userinput.space` and `app.userinput.status` stay literal. The set that
covers them is `authFull`, which also grants `member`, `pin`, `hide`, `ban`,
`lock` and two client-state collections — the whole moderation surface of a
board, asked of every user, for two writes one account makes.

## New routes

The families fail differently, on purpose.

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

`/api/fundraiser/total` is its own case and reads a third party plus a PDS. It
answers `200` whatever happens, with `total: null` when there is nothing to
show; see [The fundraiser](#the-fundraiser).

`/api/donors` reads one collection out of one repo and follows the
Constellation routes' convention rather than the database ones': always `200`
with `{ dids, available }`, where `available` is `indexAvailable` under a
shorter name. An empty list with `available: false` means we could not ask and
is sent `no-store`; a complete one is cached for five minutes. Both render as no
badges, so no caller has to branch on it.

One trap worth naming, because the home page calls both from the same loop:
`/api/flush/interactions` takes a **repeated** `uri` parameter, while
`/api/flushes/ordinals` takes a **single comma-separated** `uris`. Both cap at 25.

`/api/feedback/board` and `/api/feedback/thread` follow the Constellation
routes' convention rather than the database ones': always `200` with
`indexAvailable`, `no-store` when it is false. They have one distinction the
others do not — `space: null` with `indexAvailable: true` means the board has
not been opened yet, which is a fact about this site and cacheable, where
`space: null` with `indexAvailable: false` means we could not reach the repo that
would say. The page renders four different sentences across those states, which
is the point of carrying the flag at all.

`/api/feedback/board` reports Constellation's own `total` alongside its `items`,
so a board past the candidate ceiling in `src/lib/feedback-server.ts` says
"showing 60 of 140" instead of quietly being wrong about what is on it.

Also new: `/flush/[handle]/[rkey]`, a server-rendered permalink for a single
flush carrying its reactions and reply thread, with `opengraph-image.tsx` routes
for both it and `/profile/[handle]` so a shared link unfurls with the flush or
the flusher's totals rather than the generic card. `/feedback/[handle]/[rkey]` is
the same arrangement for one suggestion.

## New aggregates in Postgres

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
  baseline to divide by. It has since gained three more, all of them things
  `/stats` used to decide for you rather than offer: `newFlushers`, people whose
  *first* flush landed in the last 30 days — who arrived lately, as against
  `monthlyActiveFlushers`, who flushed lately; `leaderboard30d`, the board
  counted over the same window; and ten more rows on `leaderboard` itself, which
  returns twenty so the page can keep ten on screen and put the runners-up
  behind a disclosure. Both boards apply the same exclusion list. `newFlushers`
  does not, because it is read on the same tile grid as `totalFlushers`, which
  counts every distinct DID in the table — two population figures side by side
  disagreeing about who counts as a person is worse than either convention.

The three keys the page added last are typed optional in `src/lib/types/stats.ts`
and in the route, on purpose: Postgres and Vercel deploy separately, so in the
window between them — in either direction — the payload is one version of the
function and the page is another. The page renders the sixth stat tile only when
the number is really there and offers the window toggle only when the second
board is, rather than printing `undefined` or claiming a confident zero.

## Domains

The same build serves production at `flushes.app`, a staging copy at
`testing.flushes.app`, and Vercel's per-branch preview deploys. Two mechanisms
keep them straight, and they deliberately answer the "what origin is this?"
question differently.

**OAuth reads the Host header.** The client metadata document describes the
client asking for authorization *right now*, and that client is whichever
origin the browser is on: `client_id`, `client_uri`, `logo_uri` and
`redirect_uris` are all built from it. A configured origin would hand a staging
visitor production's `client_id` and the authorization server would refuse the
mismatched `redirect_uri`. `isAllowedHost` in `src/lib/site-url.ts` bounds what
a Host header may claim — `flushes.app`, `www.flushes.app`,
`testing.flushes.app`, and any `*.vercel.app` subdomain. Anything else gets a
400 from `/oauth-client-metadata.json`, and the browser client refuses to start
the flow at all with a message naming the host. Subdomains are listed
literally rather than matched as `*.flushes.app`: a wildcard would let any
subdomain that ends up pointing elsewhere mint a `client_id` under our name.

Sessions are per-origin, because the OAuth store is IndexedDB. Signing in on
staging does not sign you in on production, which is correct — they are
different OAuth clients holding separately-granted tokens.

**Everything else reads `SITE_ORIGIN`.** `metadataBase`, the canonical
`og:url`, and `robots.txt` come from `siteOrigin()`, not from the request,
because calling `headers()` inside `generateMetadata` opts a route out of static
rendering and `/flush/[handle]/[rkey]` is the page that gets shared once and
then opened by everybody at the same time.

Set `SITE_ORIGIN=https://testing.flushes.app` on the staging deployment and
leave it unset in production. It is needed at build time as well as at request
time, since statically prerendered metadata is evaluated during the build;
Vercel exposes project environment variables to both. Anything unset,
unparseable, non-https or off the allowlist falls back to production, which is
the safe direction: a staging deploy that forgot the variable renders
production URLs, where a typo'd one would render URLs pointing at nothing.

That fallback is also why `robots.txt` is generated rather than a static file.
Staging serves production's content from a custom domain, and Vercel only adds
`X-Robots-Tag: noindex` to its own `*.vercel.app` preview URLs — not to a custom
domain pointed at a preview branch. So production says `Allow: /` and every
other origin says `Disallow: /`.

Share links composed in the UI (the "Share My Stats" and Roll Up buttons) stay
pinned to `https://flushes.app` on purpose. Those post to Bluesky, and a public
post should never carry a staging URL.

## Installing it

Flushes is installable: Add to Home Screen on iOS, Install on Chrome and Edge.
`src/app/manifest.ts` is the manifest, `public/sw.js` the service worker,
`public/icons/` the icon set.

Two things about the iOS build are worth knowing before changing them.

**The wall runs behind the status bar, and that is a choice with a cost.** The
meta tag that decides it is `apple-mobile-web-app-status-bar-style`. Only its
`black-translucent` value gives the web view the whole screen; every other value
(including no value) starts the view below the status bar and lets iOS fill the
strip itself, which is the flat band across the top of the tiles.
`viewport-fit=cover` is necessary for this and is not sufficient — it only says
where the layout viewport ends. The cost of `black-translucent` is that the
clock and the battery are drawn in white and stay white, whatever is underneath.
That is 18:1 on the dark wall and about 1.1:1 on the light one, where the status
bar is effectively blank. That is a deliberate trade — the wall reaching the top
edge is worth more here than the clock — and not something to "fix" by accident.
The way back, if it is ever wanted, is a fixed strip of
`height: calc(env(safe-area-inset-top) * 1.5)` painting `--dark-wall` and masked
to fade out over its bottom third; it was built, and removed for reading as
chrome rather than as wall. None of this applies in a Safari tab, where the strip
above the page is Safari's chrome and takes its colour from `theme-color`.

**The service worker is deliberately small.** It handles same-origin GETs only,
network-first for navigations and cache-first for hashed build output, and it
never sees `/api`, `/auth`, `/oauth-client-metadata.json`, `/admin` or App
Router flight requests. There is no precache manifest and no build step: every
page here fetches its own data on mount, so a precached shell offline is a
spinner that never resolves. What it buys is installability, a second visit that
paints from disk, and `public/offline.html` instead of the browser's error page.
Bump `VERSION` in `sw.js` on any change to it — the cache names are keyed off it.

Icons are generated, not drawn:

```
npm i --no-save sharp && node scripts/generate-icons.mjs
```

Three shapes come out, because the platforms want different ones — the disc for
`purpose: any`, full-bleed art inside the 80% safe circle for `purpose:
maskable`, and a flattened opaque square for iOS, which composites transparency
onto black. The script explains each.

## Deployment

Vercel, at `flushes.app`, with `testing.flushes.app` on the `testing` branch.
Most of the app is statically prerendered. Five routes revalidate on a timer
rather than recomputing per visitor: `/api/bluesky/stats` and
`/api/flushes/profile-stats` every five minutes, `/profile/[handle]` the same
(its layout only, which holds the metadata; the page is a client component and
fetches its own data), `/flush/[handle]/[rkey]` every minute, and
`/api/flush/interactions` every thirty seconds.

Rendered per request: `/api/bluesky/feed-simple`, `/api/bluesky/profile`,
`/api/donors`, `/api/flush/reactions`, `/api/flush/replies`,
`/api/fundraiser/total`,
`/oauth-client-metadata.json` (which reads the Host header), and both
`opengraph-image` routes, which draw a card for whoever the URL names.

Nothing about the ingest pipeline deploys from here.

Every push to `main` is also mirrored to
[tangled.org/atpota.to/flushes.app](https://tangled.org/atpota.to/flushes.app)
by `.github/workflows/tangled-mirror.yml`. It pushes over SSH with the
`TANGLED_SSH_KEY` repository secret, whose public half is registered on Tangled.

## Repo layout

```
src/app/                    routes; /api/bluesky/* are the read endpoints
src/app/manifest.ts         the web app manifest
src/app/admin/              the fundraiser total, who is marked as a donor,
                            and the feedback board
src/app/feedback/           the board, and one suggestion at its own address
public/sw.js                the service worker
public/offline.html         the offline fallback, self-contained on purpose
src/lib/site-url.ts         the host allowlist and this deployment's origin
src/lib/oauth/              client, scopes, and the shared redirect constant
src/lib/api-client.ts       the only code that writes to a PDS
src/lib/feedback-client.ts  the other one: the feedback board's writes
src/lib/userinput.ts        userinput.app's lexicon, modelled and checked
src/lib/microcosm.ts        Constellation and Slingshot, server-only
src/lib/feedback-server.ts  assembling a board out of the three sources
src/lib/feedback.ts         whose board it is, and every line of its copy
src/lib/thread-order.ts     a flat list of replies into a thread; two callers
src/lib/fundraiser.ts       the campaign's facts and every line of its copy
src/lib/donors.ts           donor verifications; read the header first
src/lib/donations.ts        donation rows, switched off; read the header first
src/lib/jetstream.ts        browser firehose client
src/lib/fetch-json.ts       every HTTP read, with cancellation
lexicons/                   the six im.flushing.* record types, plus the
                            im.flushing.authApp permission set
scripts/publish-lexicons.mjs  publishes lexicons/ to the brand PDS, from build
scripts/                    icon and tile-wall generators, both run by hand
```

`AUDIT.md` records a full review of this codebase, including the parts that
were wrong. `TODO.md` tracks what remains.

## License

MIT. See [`LICENSE`](LICENSE).
