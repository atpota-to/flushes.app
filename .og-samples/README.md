# OG card samples

Renders every shape of Open Graph card the two dynamic routes can produce, so a
change to `src/lib/og-data.ts` or either `opengraph-image.tsx` can be looked at
before it is deployed. Nothing here ships — it is a local review tool.

```
npx vitest run -c .og-samples/vitest.config.mts
```

PNGs land in `.og-samples/out/`, alongside a `manifest.json` listing each card's
route, the stub behind it, the `Cache-Control` it came back with, and which of
the six well fills it drew.

It drives the real route modules and stubs only `getFlushForOg` and
`getProfileForOg`, so the palette, the wall, the emoji well, the brand PNGs, the
type scales and `renderOgCard` are all the shipping code. The lookups are stubbed
rather than hit because a local checkout has no Supabase credentials, and because
a fixed set of records is what makes two runs comparable.

Two notes on how it is wired:

- The file is `render-samples.tsx`, not `*.test.tsx`, on purpose. `npm test` runs
  vitest with no config and would otherwise collect it and fail on the `@/` alias.
- `vitest.config.mts` sets `oxc.jsx` because the app's tsconfig has
  `jsx: "preserve"` for Next, which leaves the route files' JSX unparsed.

Rendering a card containing an emoji fetches the twemoji SVG from jsdelivr, the
same as production does, so this needs a network connection. Without one the
cards fall back to the wordmark card, which is the failure being demonstrated
rather than a bug in the harness.

Rendering is timed per card and the number is in the manifest. It is worth
watching: the profile card's contribution graph, drawn as one div per day, took
12 seconds for an active profile and **51** for a mostly empty one, because
satori resolves `box-shadow` per node and an empty year is 364 nodes that each
had the inset lip the app's tiles carry. Every one of those would have timed out
in Slack. Drawn as a single SVG image instead it is 2 seconds, the same as a card
with no graph at all. Anything here over about three seconds deserves the same
suspicion.

## Layout mockups

```
npx vitest run -c .og-samples/mockups.config.mts
```

Five proposed layouts, each rendered for both routes, written to `out/mock-*`.
These are proposals rather than a preview of what ships: they are built in this
directory and nothing in `src/` imports them. What they change, and why, is at
the top of `mockups.tsx`.

Direction 2, "the app in miniature", is the one the routes now draw — kept here
alongside the four that were not chosen, because the argument for a layout is
easier to re-read next to the alternatives it was picked over.

They bundle real font binaries — Nunito and Baloo 2, fetched from Google Fonts on
first run and cached in `fonts/` — because the shipped cards run Noto Sans 400,
the only face `ImageResponse` carries, and no amount of layout fixes a card that
cannot set a bold. Both are stand-ins for decoy, which is Typekit-licensed and
cannot be handed to satori.
