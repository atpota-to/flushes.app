# design-sync notes — flushes.app / SQUISH

Repo-specific things a future sync should know. Config lives in
`.design-sync/config.json`; this file is for what the config can't say.

## Shape

- flushes.app is a **Next.js app, not a component package**. There is no
  `dist/`, so the converter's synth-entry fallback would `export *` over
  `src/` — which exports nothing useful here, because nearly every component
  is a `export default`. `.design-sync/entry.tsx` is the explicit entry
  instead, and `componentSrcMap` in the config is the matching component list.
  **Keep the two in step**: a name in one and not the other is a missing card
  or a broken one.
- The four excluded components (`ButtonSounds`, `EmojiLift`, `ScrollToTop`,
  `ServiceWorkerRegistrar`) render nothing — they are behaviour, not UI. The
  five providers are excluded from *cards* but still ship in the bundle.

## Things that had to be fixed, and would break again

- **`.d.ts` contracts need the declaration build.** Without a type tree every
  emitted `<Name>.d.ts` degrades to `[key: string]: unknown`, which is the API
  the design agent would code against. `npm run build:types`
  (`.design-sync/tsconfig.dts.json`) emits into `types/`, and package.json's
  `"types"` field points the converter at it. **Run it before the converter**
  — it is `cfg.buildCmd`, so the resync driver does this automatically.
- **Next.js host modules must stay shimmed.** `next/link`, `next/image` and
  `next/navigation` are redirected to `.design-sync/shims/` via
  `.design-sync/tsconfig.bundle.json` paths. Bundling the real ones pulls in
  Next's client router, which reads `process.env.__NEXT_*` at import time;
  `process` doesn't exist in a browser IIFE, so the whole bundle threw on
  evaluation and **every** export went missing from `window.Squish`. The
  symptom is `[BUNDLE_EXPORT] 30/30 not a component` plus `ReferenceError:
  process is not defined` on every card — if that ever reappears, check the
  paths mapping first, not the components.
- **`lib/css.mjs` is forked** (`.design-sync/overrides/css.mjs`, declared in
  `cfg.libOverrides`). Upstream's dead-`@font-face` test is
  `/url\(\s*['"]?(?!https?:|data:|\.\/fonts\/)/i`, where the optional quote
  backtracks: for a *quoted* url the negative lookahead is applied at the `"`
  instead of at `https`, so every quoted remote face reads as unresolvable.
  All six `decoy-centred` faces were dropped, taking the brand font and its
  `ascent-override`/`descent-override` pair with them. On re-sync, diff the
  fork against the bundled `lib/css.mjs` and merge upstream changes.

## Authoring previews

- **Components that draw outside their own box expect the consumer to clip
  them.** `EmojiDial` is the loud case — its CSS says so outright: the disc is
  drawn far larger than its box and "whatever wraps this owns the clip". An
  unclipped preview is a ~1000px pale disc with a thin arc of emoji: the
  component working perfectly and looking nothing like itself. The preview
  reuses ComposeFlushModal's own `.emojiDial` wrapper (overflow hidden,
  `--r-lg`, `--sky-softer`, inset shadow) at phone width.
- Preview cards are ~1000px wide. Anything designed for a phone-width sheet
  needs framing in the preview or it stretches into something the DS team
  would not recognise.
- **Real content is in `src/lib/`** — don't invent it. Achievements are in
  `achievements.ts` (real names, descriptions, emoji); the emoji palettes and
  their spoken labels are in `flush-emoji.ts` / `reaction-emoji.ts`. Cards are
  browsed by humans and imitated by the design agent, so authentic copy
  matters more than usual here.
- Style preview scaffolding with the DS's own tokens (`--space-*`, `--r-*`,
  `--sky-softer`, `--shadow-tint`), never hardcoded values.

## Known render warns

*(Warn lines triaged as legitimate. A warn NOT in this list is new — look at
it before recording it.)*

- `FlushCascade` — `NotFoundError: removeChild` during its exit animation.
  The sheet of water animates itself off the page and tears down its own
  nodes; React and the animation race on unmount. Non-blocking, renders.

## Re-sync risks

- **The brand font is remote and gated.** `decoy-centred` loads from Typekit
  (`use.typekit.net`) and `decoy` proper comes from the kit stylesheet
  `src/app/layout.tsx` loads at runtime — which is why `cfg.runtimeFontPrefixes`
  carries `decoy`. Typekit kits are domain-restricted, so **the fonts may not
  resolve inside claude.ai/design even though the CSS is correct**. If cards
  come back in a system sans, that is the cause, and the fix is a licensing
  question rather than a sync one. Nothing downstream will flag it.
- `next/image` inlines `/flushes-roll.png` as a data URI via a map in
  `.design-sync/shims/next-image.tsx`. If a component starts referencing
  another `public/` asset, add it to that map — an unmapped root-relative path
  silently 404s inside a design.
- `usePathname()` is stubbed to `'/'`, which is what makes `NavigationBar`
  show its home tab active. Change it and that card changes.
- The declaration build typechecks the whole app. If `src/` stops
  typechecking, `npm run build:types` fails and the contracts silently fall
  back to `[key: string]: unknown` on the next sync — check for that before
  trusting a suspiciously empty `.d.ts`.
- `tsconfig.json` excludes `.design-sync` so the repo's own `npm run
  typecheck` doesn't try to compile previews (which import `'im-flushing'`, a
  specifier only the converter resolves). Don't remove that exclusion.

## Preview gotchas found while authoring

- **`Skeleton` needs a white panel under it.** `--skeleton` is a pale fill for
  a `--panel` surface; on the page ground (`--sky-soft`) it is very nearly
  invisible. Every loading surface in the app puts it on a panel, so previews
  do too. `FeedRowSkeleton` / `StatCardSkeleton` / `HomeSkeleton` carry their
  own card and don't need this.
- **`FirstFlushNote` writes its localStorage flag on APPEARANCE**, not on
  dismissal (`flushes-donate-note`). Preview pages share an origin, so the
  first card to render it hides it for every card after. Its preview clears
  the key in a lazy `useState` initializer — before the child's own effect
  reads it.
- `ThemeToggle` / `SoundToggle` have exactly one look each; a second cell just
  trips validate's `variantsIdentical`. One cell each is correct.
- **The capture harness freezes the browser clock to `2024-05-15T12:00:00Z`**
  (`package-capture.mjs`, `page.clock.setFixedTime`). Any fixture date must be
  RELATIVE TO THAT, not to today: dates in the real present are in the future
  as far as the card is concerned, and every relative timestamp collapses to
  "just now". `ContributionGraph` is the exception — it takes an explicit
  `today` prop and never reads the clock.
- **The card viewport crops at ~700px.** A component whose interesting part
  renders BELOW a long body (ReplyThread's error alert sits under the
  composer, under the whole thread) needs a shorter body in that cell, not a
  taller viewport — the viewport override applies to every cell at once.
- `ComposeFlushModal`'s `checkBeforePost` has no story: it fires on submit
  only, so at rest it is pixel-identical to `Open`. Same for `ReactionBar`'s
  `signedIn={false}`, which is kept because the READ-but-not-press distinction
  is worth documenting even though it barely differs visually.
