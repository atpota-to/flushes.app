# Flushes: audit todo list

From the full codebase audit (`AUDIT.md`). 89 verified findings, adversarially
re-checked against the source before being included.

Checked items are done and on this branch. Everything unchecked is still open,
with the file to start from.

---

## Critical

- [x] **Firehose trusted a `handle` field in the record body, letting anyone post as anyone.** `scripts/firehose-worker.mjs` — identity now comes from `event.did`, never the record.
- [x] **Sign-out never revoked.** `src/lib/oauth/client.ts` — now calls `revoke(did)`; the session used to survive and sign the user back in on reload.
- [x] **Unauthenticated SSRF via caller-supplied `pdsEndpoint`.** Three dead routes deleted; the live one (`api/bluesky/profile`) rewritten to take no URL and no credentials from the caller.
- [x] **Jetstream reconnected on both `error` and `close`, multiplying sockets.** `scripts/firehose-worker.mjs` — one reconnect path, guarded, with capped backoff and jitter.

### Follow-up the code fix cannot cover

- [ ] **Re-resolve handles for every distinct DID in `flushing_records`.** Rows written before the spoofing fix keep whatever handle was stored, because the resolver only ran when the field was absent. Needs a one-off pass against the database.
- [ ] **Check whether the spoofing hole was ever exploited.** One query comparing each row's stored `handle` against what its `did` actually resolves to.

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

### Still open

- [ ] **Materialize the stats aggregates.** `src/app/api/bluesky/stats/route.ts` — the caching above is mitigation. The fix is a `stats_rollup` table maintained by the firehose worker, turning the route into one indexed read, with the true-count crawl moved onto a schedule. Needs a migration.
- [ ] **Extract `FlushCard` and `useFlushActions`.** `src/app/page.tsx`, `src/app/profile/[handle]/page.tsx` — the feed row and its edit/delete handlers are still duplicated across the two remaining pages. Deleting `/feed` and `/dashboard` removed two of the four copies; these two are left.
- [ ] **Add a shared fetch layer with `AbortController`.** There is still no cancellation anywhere in the app, so typing "da" then "dame" can land the slower response last, and double-clicking Refresh interleaves two responses.
- [ ] **Add ESLint, a typecheck script and CI.** `"lint": "next lint"` is declared but eslint is not installed and no config exists, so the script opens Next's setup wizard instead of linting. This is the root cause behind most of the findings above — `no-unused-vars` alone would have caught four unimported files.

---

## Medium

### Data and correctness

- [x] **`createPost` guessed the emoji by scanning the text**, iterating the list sorted by string length rather than position. Picking 💩 with 🚽 in the text stored 🚽. Now passed as a parameter.
- [ ] **Records are written with no lexicon validation.** Nothing loads `lexicons/im/flushing/right/now.json` — not imported, not codegen'd — and the two writers build the record independently, so they can drift. The only length check is `text.length > 59`, which counts UTF-16 code units, not graphemes.
- [ ] **The profile page reimplements a deleted server route in the browser**, minus every fallback it had, with no page cap on the crawl and no virtualization on render. `src/app/profile/[handle]/page.tsx`
- [ ] **Write-path controls are client-side only.** On atproto you cannot prevent the write, so enforce at ingest: drop lexicon-invalid records in the worker and apply a per-DID insert budget.
- [ ] **Add a unique index on `uri` and upsert**, to close the check-then-insert race in the worker.
- [ ] **Enable RLS and switch the read routes to the anon key.** Two routes still read `SUPABASE_SERVICE_ROLE_KEY`.

### Frontend

- [ ] **No `error.tsx`, `not-found.tsx` or `loading.tsx` anywhere.** Any render throw drops to Next's unstyled default with no `reset()`.
- [ ] **`EditFlushModal` is not an accessible dialog** — no `role`, no `aria-modal`, no Escape handler, no focus move or restore. Focus starts behind the backdrop and Tab walks out into the feed, on the destructive path.
- [ ] **An unstable object prop silently resets the edit form mid-typing.** Key the modal off `flushData.uri`.
- [ ] **`globals.css` duplicates the entire dark palette verbatim** — 42 byte-identical lines that must be kept in sync by hand.

### Tooling

- [ ] **Zero automated tests.** The riskiest logic is pure and trivially testable: `content-filter`, the AT-URI parse/build, the grapheme limit, `time-utils`, and the Jetstream event-to-row mapping.
- [ ] **60 `: any` against `strict: true`**, including `.filter((entry: any): entry is any => …)` — a type guard narrowing `any` to `any`.
- [ ] **`cbor-web` is a phantom dependency.** The only mention outside `node_modules` is `package.json` itself. `ws` and `dotenv` are app dependencies whose only importer is the worker.
- [ ] **The README documents four things that don't exist** — `.env.example`, `sql/setup.sql`, the wrong domain, and an MIT licence with no LICENSE file. The app and worker also use different env var names for the same credentials.
- [ ] **`next.config.js` has a misplaced `serverActions` key** (a sibling of `experimental`, so it is ignored) and uses `images.domains`, which is removed in Next 16 and will block the upgrade.

---

## Low

- [x] Dead error branch in the worker's handle backfill: `{ updateData, updateError }` where supabase-js resolves `{ data, error }`, so every outcome logged success.
- [x] OpenGraph and Twitter images pointed at `/og-image.png` while `public/` contains `og-image.jpg`, so every social share unfurled with a missing image.
- [x] `ThemeToggle` called `useTheme()` inside a try/catch — a conditional hook.
- [ ] The callback page's 30-second timeout is unreachable: its effect sets `processed` in cleanup, so the re-run returns early.
- [ ] Pagination cursor is passed to `.lt('id', …)` with no `Number()` coercion, so a non-numeric `before=` returns a raw PostgREST error to the client.
- [ ] No `:focus-visible` rule anywhere, and `outline: none` on six inputs.
- [ ] No `prefers-reduced-motion` block, despite an infinite spinner and hover transforms on 28 emoji buttons.
- [ ] `/stats` and `/profile` have no `<h1>`, and heading order skips levels.
- [ ] `"target": "es5"` in tsconfig, so `for...of` over a Set is rejected for no runtime benefit.
- [ ] The OAuth success screen references two CSS classes that do not exist in its stylesheet.

---

## UX and design

- [ ] **Every feed action destroys the feed.** One `loading` flag drives a hard swap, so refreshing replaces the list with a spinner and collapses the page. Split into `loading` / `refreshing` / `loadingMore` and the scroll-restore hack deletes itself.
- [ ] **Posting has no optimistic echo.** Banner, 2s of nothing, composer slams shut, feed vanishes into a spinner, feed returns. Insert the row immediately — the row is the confirmation.
- [ ] **A signed-out visitor is given nothing to do.** The composer is gated behind auth, and the empty state says "Login and be the first" where "Login" is plain text, not a link.
- [ ] **The primary brand colour fails WCAG AA.** `#5badf0` on white is 2.42:1 against a 4.5:1 requirement — every primary button and inline link. `--secondary-color` already passes at 4.6:1.
- [ ] **Error banners are hardcoded light-mode**, so in dark mode they are bright pastel slabs — on exactly the surfaces shown when something has gone wrong.
- [ ] **The mobile nav eats a third of the viewport** — roughly 250px of sticky chrome on a 667px phone.
- [ ] **The collapsed composer keeps 30 invisible controls in the tab order.**
- [ ] **The product calls its core object four different names** across five strings, and the empty states leak the data model.
- [ ] **"Flushes Roll Up 2025" is hardcoded to 2025**, and Peak Flush Hour uses the viewer's timezone rather than the author's.
- [ ] **Six copy-pasted spinners, four flavours of loading copy, no skeletons.**
- [ ] **The profile page fetches an avatar and never renders it**, and blocks on the full history before showing anything.
- [ ] **There is no type, space or radius scale** — 30 colour tokens and nothing else, so 18 distinct font sizes are in use.
- [ ] **Touch targets are under 44px** on the emoji grid, where picking the wrong emoji is the easiest mistake in the app.

---

## Feature ideas

Ranked by leverage per unit of work.

- [ ] **1. Replace the Refresh button with a browser-side Jetstream subscription.** The code says `// Removed auto-refresh to avoid excessive API calls`; the worker already proves the app can consume Jetstream. The socket lives in the user's browser, so it costs nothing server-side, and it deletes the Refresh button and the cachebusting along with it.
- [ ] **2. A following-only feed from the viewer's own follow graph.** Every feed surface is global, so a new user's first screen is 20 strangers. The follow graph is public and lives in the user's repo — no new scope, no writes.
- [ ] **3. Lexicon v2.** `langs` is passed on every flush and silently dropped; edits preserve the original `createdAt` so an edited flush is indistinguishable from an original. Optional `updatedAt`, `via`, `langs`, `facets` and `tz` are additive, so no migration — and `tz` fixes the peak-hour bug.
- [ ] **4. Reactions as `im.flushing.reaction`, counted via Constellation backlinks.** Reusing `app.bsky.feed.like` is schema-legal but the AppView only hydrates likes whose subject is a post, so you would get zero counts *and* pollute the user's Likes tab.
- [ ] **5. A Bluesky feed generator — of flushers' posts, not flushes.** `getFeedSkeleton` entries are hydrated as `app.bsky.feed.post`, so raw flush URIs are silently dropped. A "Flushers" feed of ordinary posts by DIDs in your table needs zero new writes.
- [ ] **6. Make `/shortcut` a real documented write path.** `com.atproto.repo.createRecord` on the user's own PDS *is* the API — about 15 lines of curl, working from Shortcuts, Home Assistant, or a Pi wired to a bathroom door.
- [ ] **7. "N people are flushing right now."** The app is called *I'm flushing right now* but the record has only `createdAt`, so the one thing the name promises is not computable. An optional `endedAt` plus the browser socket gives a live counter.
- [ ] **8. Export, nuke and import your own history.** Both halves already exist in the code — the profile page crawls the collection, `api-client` deletes a record. Nobody connected them.
