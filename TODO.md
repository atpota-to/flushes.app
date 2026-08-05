# Flushes: audit todo list

From the full codebase audit (`AUDIT.md`). 89 verified findings, adversarially
re-checked against the source before being included.

Checked items are done and on this branch. Everything unchecked is still open,
with the file to start from.

All four criticals are closed. Two highs are not: `FlushCard` is still not
extracted, and DNS rebinding still defeats the outbound address rules — both
noted below. Several items were found by the fixes rather than by the audit —
those are marked where they appear.

---

## Critical

- [x] **Firehose trusts a `handle` field in the record body, letting anyone post as anyone.** Fixed in this repo's `scripts/firehose-worker.mjs` — but that worker turned out never to have run, and has been deleted. Ingest is a shared consumer maintained elsewhere; **checked there and it is not vulnerable** — `anisota/jetstream-consumer` takes `handle` only from `resolveHandle(did)` and its field map for `im.flushing.right.now` names `emoji` and `text` and nothing else, so a `handle` in a record body is never read. Never exploited either: all 2,799 live records were checked and none carries a field outside the lexicon.
- [x] **Sign-out never revoked.** `src/lib/oauth/client.ts` — now calls `revoke(did)`; the session used to survive and sign the user back in on reload.
- [x] **Unauthenticated SSRF via caller-supplied `pdsEndpoint`.** Three dead routes deleted; the live one (`api/bluesky/profile`) rewritten to take no URL and no credentials from the caller.
- [x] **The same SSRF, reopened one hop later by HTTP redirects.** The address rules gated the first request only; the default `redirect: 'follow'` then chased up to twenty more, cross-origin and cross-scheme, so `did:web:attacker.example` answering `302 Location: http://169.254.169.254/…` put us right back at cloud metadata — and through `getRecord` the body was echoed to the caller. `src/lib/pds.ts` and `src/lib/constellation.ts` now pass `redirect: 'manual'` and treat any 3xx as a failed fetch.
- [x] **Trailing-dot bypass of the hostname denylist.** `https://localhost.` keeps its dot through `new URL()` (only IPv4 literals get it stripped), so it was `!== 'localhost'` and passed. Hostnames are normalised — lowercased, trailing dots removed — before every comparison, and single-label names (`did:web:metadata`, which resolves through the host's DNS search domain) are now refused too.
- [x] **Jetstream reconnected on both `error` and `close`, multiplying sockets.** Moot in this repo now the unrun worker is deleted; the correct pattern (single guarded reconnect, capped backoff with jitter) lives in `src/lib/jetstream.ts` for the browser client. Checked the shared consumer: it does not have this bug — `jetstream-consumer/src/jetstream.js` reports on `error` and reconnects only from `close`, with capped exponential backoff.

### Follow-up the code fix cannot cover

- [x] **Re-resolved handles for every distinct DID.** 378 rows across 48 DIDs repaired against the network; pre-repair snapshot kept in `flushing_records_handle_backup_20260801` (service-role only). The worker now verifies bidirectionally, so claims that fail don't get stored.
- [x] **Checked whether the spoofing hole was ever exploited — it was not.** All 2,799 records still present across the 230 repos were fetched and inspected; none carries any field beyond the lexicon's three, let alone a `handle`.

---

## High

- [x] **`transition:generic` scope.** Granted blanket write access to the user's entire repo, including `app.bsky.feed.post` and `app.bsky.graph.block`. Now `atproto repo:im.flushing.right.now`.
- [x] **`client_id` hardcoded to production.** OAuth was impossible on localhost and preview deploys, so the auth path could only ever be exercised by shipping. Metadata is now generated per-request from the Host header, with the loopback client id for localhost.
- [x] **OAuth codes and PKCE verifiers written to logs in full.** Went with the deleted token route; the feed route's header logging went with that route.
- [x] **~4,400 unreachable lines.** Four dead lib files, six dead API routes, two orphaned pages. Dead route handlers were still deploying as public endpoints, which is what made the SSRF reachable.
- [x] **Root layout disabled server rendering for the whole app.** `ClientOnly` + `force-dynamic` meant the server shipped an empty body. Every page except `/profile/[handle]` is now statically prerendered.
- [x] **Theme flashed on every load**, and the provider toggled a `.dark` class matching no CSS anywhere. Blocking script in `<head>`; dead class handling removed.
- [x] **The 28-emoji allowlist existed in 8 copies**, serving three different roles, with "keep in sync" comments as the only enforcement. Now one `src/lib/flush-emoji.ts`.
- [x] **The record type was declared 8 times under two incompatible conventions.** Now one `src/lib/types/flush.ts`.
- [x] **`/api/bluesky/stats` recomputed everything per visitor** — two full table scans plus up to ~1,500 outbound requests, uncacheable by declaration. Now prerendered with a 5-minute revalidate.
- [x] **The worker's module type was ambiguous.** Renamed to `.mjs` with an `engines` pin. (The audit claimed it could not run at all; that is only true on Node 18 and Node 20 before 20.19 — newer Node detects module syntax and reparses.)

### Larger high-priority work

- [x] **Materialized the stats aggregates.** `get_flushing_stats()` does it in one grouped scan; the route is 123 lines instead of 620. The per-user PDS crawl is off the request path — re-adding it as a scheduled job is below.
- [x] **Extracted `useFlushActions`.** The edit/delete handlers and modal state are shared, and the stale-closure `setEntries(entries.map(...))` is fixed.
- [ ] **DNS rebinding still defeats the outbound address rules.** `isSafePublicHostname` in `src/lib/pds.ts` validates a *name*, then the socket layer resolves it independently, so a host that answers with a public address for our check can answer `127.0.0.1` for the connection a millisecond later. No denylist can close that gap. The fix is a resolve-then-pin dialer — resolve once, validate every returned address, connect to the pinned address with the `Host` header preserved and redirects still refused — which means a custom `undici` Agent and is a change of its own rather than a tweak to the existing checks. Everything reachable this way is bounded by what a PDS `getRecord` response can carry, and the redirect and literal-address holes (both closed above) were the cheap versions of the same attack.
- [ ] **Extract `FlushCard`.** Still not done, and now worse: the feed-row JSX is duplicated across *three* pages rather than two, the flush permalink having been added without it. Blocked on unifying `page.module.css`, `profile.module.css` and `flush.module.css`, whose class names have diverged — worth doing as its own change rather than bolted onto the hook extraction.
- [x] **Added a shared fetch layer with `AbortController`.** `src/lib/fetch-json.ts`; every caller converted.
- [x] **Added ESLint, a typecheck script and CI.** Turning it on immediately found the slur-filter bug below.

---

## Medium

### Data and correctness

- [x] **The slur filter was bypassed by its own obfuscation handling.** `containsBannedWords` built a `normalizedText` (digit-for-letter substitution, stripped separators) and then tested the explicit slur regexes against the *raw* text, so `n1gger` and `f.a.g` passed while the far milder word list was checked correctly. Found by enabling ESLint.
- [x] **Replaced the hand-rolled filter with `obscenity`.** The word list, the seven slur regexes and the `String.replace` de-obfuscation chain are gone; matching is now a maintained library with word-boundary assertions, a false-positive whitelist and a real transformer pipeline (confusables, leetspeak, duplicate collapsing). This closes the Scunthorpe half of §12 — "is in class", "passing time" and "brushing up on a skill" were all being dropped from the feed by the ≤4-character substring rule. What stays local is policy: a two-tier severity model (hate and spam hidden, profanity asterisked), a bathroom-vocabulary allowlist so the app can talk about what it is for, and ~23 supplementary slur terms obscenity's dataset misses. Considered and rejected for now: ROOST's Osprey and Coop are a Python rules engine and a review dashboard, neither of which classifies text, and the hosted classifiers their directory points at (Perspective API, Detoxify) cannot run client-side or once per feed row.
- [ ] **Read-time moderation is still deletion, not labels.** The second half of §12. Profanity no longer removes a record, but hate speech and spam still make it disappear with no explanation to its author. The protocol-native answer is an `app.bsky.labeler.service` — or, cheaper, a `hidden` column keyed by record URI — rendering flagged flushes collapsed-with-reveal instead of dropping them. That also fixes the pagination dead-end, since filtering would move behind the DB `LIMIT` rather than in front of it.
- [x] **`createdAt` is accepted unvalidated from the record body.** One live row claims 0001-01-01, which stretched the stats date span to 739,828 days and drove "flushes per day" to 0.0. Defended read-side: `get_flushing_stats()` falls back to `indexed_at` for implausible values. The ingest-side fix has now landed in the shared consumer too (`jetstream-consumer/src/validate.js`): a `createdAt` outside 2020-01-01 … now+24h, or one that does not parse at all, is replaced by ingest time. A plausible one is stored verbatim rather than round-tripped through `Date`, which would truncate atproto's nanosecond precision.
- [x] **The stats page re-resolved handles the server already had.** A `Promise.all` hitting plc.directory once per leaderboard row, inside the loading window that gated the whole page render.
- [x] **`createPost` guessed the emoji by scanning the text**, iterating the list sorted by string length rather than position. Picking 💩 with 🚽 in the text stored 🚽. Now passed as a parameter.
- [ ] **Records are written with no lexicon validation.** Nothing loads `lexicons/im/flushing/right/now.json` — not imported, not codegen'd — and the two writers build the record independently, so they can drift. The only length check is `text.length > 59`, which counts UTF-16 code units, not graphemes. The two new collections are written the same way: `reaction.json` and `reply.json` document a shape that `api-client.ts` reimplements by hand, so there are now three lexicons nothing checks against.
- [ ] **The profile page reimplements a deleted server route in the browser**, minus every fallback it had, with no page cap on the crawl and no virtualization on render. `src/app/profile/[handle]/page.tsx`
- [ ] **Write-path controls are client-side only.** On atproto you cannot prevent the write, so enforcement belongs at ingest — in the shared consumer, not here: drop lexicon-invalid records and apply a per-DID insert budget. **Half done:** lexicon validation now runs at ingest (`jetstream-consumer/src/collections.js`, `src/validate.js`). The per-DID insert budget is still open, and the consumer deliberately does *not* apply the banned-word filter — that list is a long, frequently-edited read-side artefact and a copy of it in the consumer would drift toward an index quietly missing records.
- [x] **Use upsert in the shared consumer** to close the check-then-insert race. (`uri` already carries a unique constraint, so the index half of this is done.) Confirmed: the v2 consumer upserts on `uri`, and de-dups within a batch so the same record twice in one flush cannot trip "ON CONFLICT DO UPDATE cannot affect row a second time".
- [x] **The index had drifted from the repositories in both directions, and one-off reconciliation closed it.** Measured against all 231 authors' own repos on 2026-08-03: the consumer was missing creates *and* not applying deletes. `plumber.flushes.app` was short 10 of its 44 records (23%), `dennis.plumbob.social` carried 11 rows the repo no longer had, `xan.lol` was short 2, `dame.is` short 3. Because milestone ordinals count index rows, Dennis's "300th flush" badge had fired about eleven flushes early. Repaired: 24 stale rows deleted, 60 restored, pre-repair snapshot in `flushing_records_reconcile_backup_20260803` (service-role only). 18 DIDs whose PDS was unreachable were skipped deliberately — an unreachable server and an emptied repo look identical over the wire, and treating one as the other would delete a live history. ~~This re-drifts until the consumer is fixed; it is a repair, not a cure.~~ **The cure has landed.** Three write-path bugs in `jetstream-consumer` accounted for both directions of the drift: a failed batch was dropped rather than retried (the buffer was cleared *before* the write, so one 5xx or one throw lost everything queued behind it), one row Postgres refused failed the whole 500-row chunk with it, and the firehose cursor advanced on receipt rather than on durability, so a crash skipped whatever was still buffered. Writes now retry with backoff, data errors bisect to isolate the offending row, and the cursor is a watermark held behind the oldest un-durable event. Worth re-running the reconciliation once to confirm it stays closed.
- [x] **Six records exist in repositories that the index deliberately does not carry.** All from launch week: two `<script>alert(…)</script>` probes, three with free text in the `emoji` field (`'test'`, `'Luna was here 8 March 2025'`, `'@flicknow.xyz'`), and one with 18KB of text against a 236-byte cap. The read path already refuses every one of them, so indexing them would only inflate counts with rows the feed will not render. The reconciliation applied that as a rule; **the consumer now applies it at ingest too** — four of the six are rejected by lexicon validation (the 18KB body against the 236-byte/59-grapheme cap, the three `emoji` values that are not a single grapheme; grapheme-counted, so `😮‍💨` and `1️⃣` still pass). The two `<script>` probes are within the lexicon and stay a read-side matter, per the item above.
- [x] **Serve replies and reactions from our own index.** All three interaction routes now read `flushing_replies` / `flushing_reactions` instead of Constellation plus per-author PDS hydration. `/api/flush/interactions` went from three Constellation requests *per flush* — 75 outbound requests for a page of 25, each able to fail independently — to one `get_flush_interaction_counts()` call for the whole page; it also returns the per-emoji tally now, which it previously could not afford because that needed every reaction record fetched from its author's repo. `/api/flush/replies` is one indexed read on `(root_uri, sort_at)` with `assignDepths`/`orderThread` unchanged on top, so the 5-second hydration budget that silently truncated a busy thread — and dropped anyone whose PDS was slow — is gone. Handles come denormalised on the row. `indexAvailable` survives with a shifted meaning ("the query ran", not "Constellation answered") so no client changes; the content filter stays, being the only gate on reply text and deliberately absent from the consumer. `src/lib/constellation.ts` is deleted along with `mapWithConcurrency`, whose own doc named hydration as its only purpose — git history has both if a reconciliation job wants them.
- [ ] **Reconcile the interaction index against Constellation periodically.** Our index knows only what the consumer saw; Constellation knows what the whole network saw. The consumer retries failed writes and holds its cursor behind anything not yet durable, so the gap should stay closed — but "should" is doing work there, and the flush index drifted in both directions for months before anyone measured it. The same one-off script shape that reconciled `flushing_records` against 213 author repos applies here, against `/links` for the two collections.
- [x] **`id DESC` is the feed's definition of "newest", and it is not one.** `id` is insertion order, which equals chronological order only while ingest is strictly live. Backfilling 60 historical records put March 2025 flushes at the top of the feed, and 33 inversions already existed before that. Renumbering all 2,951 rows chronologically fixed it for a while and did not stop it recurring — four rows written with backdated `createdAt` on 2026-08-04 put two of the previous evening's flushes above that morning's. **Now ordered on the sanitised timestamp.** `flushing_records.sort_at` is `created_at`, believed however far back it is dated, maintained by a trigger so the consumer needs no change and any other writer gets it right too. **Backdating is allowed up to a week**, and the two directions are asymmetric on purpose: the past is believed for seven days (beyond that the claim is either backdating past what the product allows or nonsense — `0001-01-01`, epoch zero, a dead clock battery), while a timestamp ahead of the commit is never believed at all, because that is the only direction that can be abused: a flush dated 2099 would pin itself to the top of the feed permanently. **The week is measured from `committed_at` — Jetstream's `time_us`, when the record entered the network — not from `indexed_at`.** That distinction is the point of the column: `indexed_at` conflates the author backdating (their intent, which the limit is about) with the consumer being slow (our problem, not theirs), so measured against it a consumer down for eight days would decide every record it recovered had been backdated past the limit and pile a week of other people's flushes at the top of the feed — the precise failure this ordering work exists to fix. A Jetstream replay redelivers the original `time_us`, so a recovery run carries true commit times; rows predating the column, or restored from a PDS, fall back to `indexed_at`. Verified against the live table: a flush backdated 3 days is honoured, one backdated 21 days sorts as its commit, and one correctly dated 21 days ago whose row was written today keeps its real date. `get_flushing_stats()` now reads the same column instead of carrying its own copy of the rule (captured into `anisota/sql/get_flushing_stats.sql`, which was previously version-controlled nowhere); its output is unchanged. The feed reads `get_flush_feed()`, and pagination is keyset on `(sort_at, id)` rather than `id`: `id` alone is not a total order here (rows share a `sort_at` to the second) and paginating on it over a differently-ordered list both skips and repeats rows. Verified by walking all 2,958 rows in 119 pages — no duplicates, no gaps, no inversions — with the cursor confirmed as an index scan. `before=` now takes the opaque cursor the API hands out, and a bare integer is still accepted so a tab mid-scroll doesn't break. The client places live Jetstream arrivals by timestamp rather than prepending, or it would reintroduce the same bug one layer up. DDL in `anisota/sql/add_flushing_chronological_feed.sql`.
- [ ] **`indexed_at` is load-bearing in a way nothing documents.** Every consumer treats a large `created_at`/`indexed_at` gap as a bogus timestamp and substitutes `indexed_at`. That is right for the row claiming 0001-01-01, and wrong for any legitimate backfill: stamping `indexed_at = now()` on a 2025 record moves it to today in the feed, the contribution graph, the streaks and the ordinals at once. The reconciliation sets `indexed_at = created_at` for backfilled rows; **a consumer replaying history must do the same.** Now at least written down where it binds — `jetstream-consumer/src/mapper.js` says it at the line that stamps the column — but live ingest is the only path that exists there, so nothing enforces it for a future backfill tool.
- [ ] **Reconsider the service-role key in the two read routes.** RLS is already enabled on `flushing_records` and the anon key returns nothing, so switching the read routes to anon needs a select policy written first — it is not a drop-in swap.

### Frontend

- [x] **Added `error.tsx`, `not-found.tsx` and `loading.tsx`.** There were none, so any render throw hit Next's unstyled default with no `reset()`.
- [x] **`EditFlushModal` is a real dialog now** — native `<dialog>.showModal()` in a portal, so Escape, the focus trap and inertness come from the platform, with focus restored on close.
- [x] **The edit form no longer resets mid-typing.** Keyed off `flushData.uri` rather than object identity.
- [x] **`globals.css` no longer duplicates the dark palette.** Written once as `--dark-*`; both switching blocks contain zero colour literals. All four theme states verified.

### Tooling

- [ ] **Tests cover one module.** Vitest is installed and wired into CI, and `content-filter` has 138 assertions — but it is the only module with any. Still untested and still the easiest wins: `src/lib/achievements.ts`, `src/lib/milestones.ts` and `src/lib/contribution-graph.ts` are pure, dependency-free, React-free, and both take an injected clock precisely so they can be tested. Alongside the pre-existing candidates: the AT-URI parse/build, the grapheme limit, `time-utils`, and the Jetstream event-to-row mapping.
- [ ] **60 `: any` against `strict: true`**, including `.filter((entry: any): entry is any => …)` — a type guard narrowing `any` to `any`.
- [x] **Removed `cbor-web`, `ws` and `dotenv`.** `cbor-web` was referenced nowhere at all; `ws` and `dotenv` existed only for the deleted worker, so Vercel was installing a Node WebSocket server the app could never use.
- [ ] **The README documents four things that don't exist** — `.env.example`, `sql/setup.sql`, the wrong domain, and an MIT licence with no LICENSE file. The app and worker also use different env var names for the same credentials.
- [x] **Fixed `next.config.js`**: the misplaced `serverActions` key is gone and `images.domains` is now `remotePatterns`, unblocking the Next 16 upgrade.

---

## Low

- [x] Dead error branch in the worker's handle backfill: `{ updateData, updateError }` where supabase-js resolves `{ data, error }`, so every outcome logged success.
- [x] OpenGraph and Twitter images pointed at `/og-image.png` while `public/` contains `og-image.jpg`, so every social share unfurled with a missing image.
- [x] `ThemeToggle` called `useTheme()` inside a try/catch — a conditional hook.
- [ ] The callback page's 30-second timeout is unreachable: its effect sets `processed` in cleanup, so the re-run returns early.
- [ ] Pagination cursor is passed to `.lt('id', …)` with no `Number()` coercion, so a non-numeric `before=` returns a raw PostgREST error to the client.
- [ ] No `:focus-visible` rule anywhere, and `outline: none` on six inputs.
- [ ] No `prefers-reduced-motion` block, despite an infinite spinner and hover transforms on 28 emoji buttons.
- [x] `/stats` and `/profile` have no `<h1>`, and heading order skips levels. Both pages now open with an `<h1>` and descend without skipping.
- [x] **tsconfig target es5 → ES2017.**
- [ ] The OAuth success screen references two CSS classes that do not exist in its stylesheet.

---

## UX and design

- [x] **Every feed action destroys the feed.** One `loading` flag drives a hard swap, so refreshing replaces the list with a spinner and collapses the page. Split into `loading` / `refreshing` / `loadingMore` and the scroll-restore hack deletes itself. Split into loading / refreshing / loadingMore; the list stays mounted and the scroll-restore hack is gone.
- [x] **Posting has no optimistic echo.** Banner, 2s of nothing, composer slams shut, feed vanishes into a spinner, feed returns. Insert the row immediately — the row is the confirmation. The row is inserted immediately and reconciled by uri. It was first shipped drawn apart from the feed — recessed, 0.9 opacity, a "Posting..." chip where its timestamp goes, the author labelled "You" — which turned out to be reporting the lag in our own index by making the author's own flush the one row that looked unfinished, with no permalink, no pencil and no way in. The record exists on the author's PDS before the row is drawn, so it now renders as an ordinary row: their handle, their permalink, reactions and replies live, wearing the same arrival halo a live arrival wears. Only what the index is the sole source of — the reaction counts and the ordinal behind the milestone sticker — waits.
- [x] **A signed-out visitor is given nothing to do.** The composer is gated behind auth, and the empty state says "Login and be the first" where "Login" is plain text, not a link. Signed-out prompt in the composer's slot; the empty-state “Login” is a real link.
- [x] **The primary brand colour fails WCAG AA.** `#5badf0` on white is 2.42:1 against a 4.5:1 requirement — every primary button and inline link. `--secondary-color` already passes at 4.6:1. Text now sits on --accent-accessible: 5.85:1 light, 6.40:1 dark, both measured.
- [x] **Error banners are hardcoded light-mode**, so in dark mode they are bright pastel slabs — on exactly the surfaces shown when something has gone wrong. Tokenised; four previously-undefined custom properties now resolve.
- [x] **The mobile nav eats a third of the viewport** — roughly 250px of sticky chrome on a 667px phone. Collapsed to a 56px bar below 600px.
- [x] **The collapsed composer keeps 30 invisible controls in the tab order.** Removed from the focus order, with aria-expanded/aria-controls on the toggle.
- [x] **The product calls its core object four different names** across five strings, and the empty states leak the data model. It is a “flush” everywhere, and the empty states no longer leak the data model.
- [x] **"Flushes Roll Up 2025" is hardcoded to 2025**, and Peak Flush Hour uses the viewer's timezone rather than the author's. Derived from the data; peak hour is now labelled as viewer-local.
- [x] **Six copy-pasted spinners, four flavours of loading copy, no skeletons.** Skeleton primitives replace them; error.tsx / not-found.tsx / loading.tsx added.
- [x] **The profile page fetches an avatar and never renders it**, and blocks on the full history before showing anything. Rendered at 64px via next/image.
- [x] **There is no type, space or radius scale** — 30 colour tokens and nothing else, so 18 distinct font sizes are in use. Six-step type scale, 4px space scale and three radii, chosen from what the modules already used.
- [x] **Touch targets are under 44px** on the emoji grid, where picking the wrong emoji is the easiest mistake in the app. 44px minimum at every breakpoint.

---

## Feature ideas

Ranked by leverage per unit of work.

- [x] **1. Replaced the Refresh button with a browser-side Jetstream subscription.** `src/lib/jetstream.ts` + `src/lib/useFlushStream.ts`. Verified against the live network: replaying from a cursor just before the newest database row delivered that exact record. Opened without a cursor (one makes Jetstream replay at ~90 frames/s) and closed while the tab is hidden (identity/account events stream unconditionally at ~0.4 MiB/hour/tab). Refetches on reconnect to fill the gap. The Refresh button survives as a fallback while the socket is down.
- [ ] **2. A following-only feed from the viewer's own follow graph.** Every feed surface is global, so a new user's first screen is 20 strangers. The follow graph is public and lives in the user's repo — no new scope, no writes.
- [ ] **3. Lexicon v2.** `langs` is passed on every flush and silently dropped; edits preserve the original `createdAt` so an edited flush is indistinguishable from an original. Optional `updatedAt`, `via`, `langs`, `facets` and `tz` are additive, so no migration — and `tz` fixes the peak-hour bug.
- [x] **4. Reactions as `im.flushing.reaction`, counted via Constellation backlinks.** Reusing `app.bsky.feed.like` is schema-legal but the AppView only hydrates likes whose subject is a post, so you would get zero counts *and* pollute the user's Likes tab. Shipped, with `im.flushing.reply` alongside it (`app.bsky.feed.post`'s reply shape verbatim). Read through Constellation plus per-author PDS hydration, because the Supabase index is fed by a consumer outside this repo and — at the time — was never going to carry a new collection. Constellation lags the firehose by seconds, so every surface holds optimistic state and the routes distinguish "zero" from "could not ask" via `indexAvailable`. **That premise has since changed and the routes have been swapped over:** the shared consumer indexes both collections into `flushing_replies` and `flushing_reactions`, and all three routes read those instead. Constellation is no longer on the read path — see "Serve replies and reactions from our own index" above. Backdating is *not* honoured for either collection: a reply and a reaction are both responses to something, so they are ordered and timestamped by when they entered the network, not by what they claim. The OAuth scope widened to name all three collections: **sessions issued before this change must sign out and back in before they can react or reply**, which the UI detects and says.
- [ ] **5. A Bluesky feed generator — of flushers' posts, not flushes.** `getFeedSkeleton` entries are hydrated as `app.bsky.feed.post`, so raw flush URIs are silently dropped. A "Flushers" feed of ordinary posts by DIDs in your table needs zero new writes.
- [ ] **6. Make `/shortcut` a real documented write path.** `com.atproto.repo.createRecord` on the user's own PDS *is* the API — about 15 lines of curl, working from Shortcuts, Home Assistant, or a Pi wired to a bathroom door.
- [ ] **7. "N people are flushing right now."** The app is called *I'm flushing right now* but the record has only `createdAt`, so the one thing the name promises is not computable. An optional `endedAt` plus the browser socket gives a live counter.
- [ ] **8. Export, nuke and import your own history.** Both halves already exist in the code — the profile page crawls the collection, `api-client` deletes a record. Nobody connected them.

---

## Also shipped on this branch

Not audit findings — work that came with the reactions build and is complete.

- [x] **Flush permalinks.** `/flush/<handle>/<rkey>`, server-rendered, with the reaction bar and reply thread on it. Every feed timestamp now links to one.
- [x] **Contribution graph, streaks, achievements, flush buddies** on the profile page, all from a single `get_flusher_profile_stats` call rather than the browser crawl. Fifteen achievements; buddies are people who flushed within five minutes of you at least twice.
- [x] **Live odometer** on the home page, seeded from the stats route and moved by the Jetstream socket already open — no second connection.
- [x] **Milestone highlights** on feed rows, from `get_flush_ordinals`: first, every hundredth, every thousandth, and 69/420.
- [x] **Emoji trends** on `/stats`: last 30 days against the 30 before, from a new `emojiTrends` key on the existing aggregate.
- [x] **Generated OG cards** for a flush and for a profile, so a shared link unfurls with content instead of the generic image.

What this section does *not* claim: none of the above is covered by a test, the
records behind it are written without lexicon validation, and the three pages
that render a flush row still render three copies of it. Those are the open
items above, not oversights of this list.
