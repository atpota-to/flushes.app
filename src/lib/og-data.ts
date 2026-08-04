/**
 * Everything the two Open Graph cards are made of: the data behind them, the
 * palette they are painted in, and the render call that turns one into a PNG.
 *
 * The cards are the only part of this app most people ever see — an unfurl in
 * Slack, Bluesky, Discord or iMessage is the first and often the last
 * impression a link makes. That makes the failure modes wildly asymmetric: a
 * card with a stale flush count costs nothing, while a route that throws
 * removes the preview from *every* link anyone has ever posted, including the
 * ones that unfurled fine yesterday. So nothing in this file throws. Every
 * lookup collapses to `null` and the caller draws the generic card, and
 * `renderOgCard` catches a failed render rather than letting it escape as a
 * 500. The brand PNGs are on the same footing: an unreadable file is a card
 * without a logo, never a card that 500s.
 *
 * The cards are drawn in Squish, the site's design system, restated as literals
 * because satori resolves no custom properties — see `OG_PALETTE` for the rule
 * that keeps the two in step.
 *
 * Server-only: it reads Supabase with the service-role key and the filesystem.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type CSSProperties, type ReactElement } from 'react';
import { ImageResponse } from 'next/og';
import { createClient } from '@supabase/supabase-js';
import { moderateText } from '@/lib/content-filter';
import { toneFor } from '@/lib/emoji-tone';
import { DEFAULT_FLUSH_EMOJI, isAllowedEmoji, toFlushEmoji } from '@/lib/flush-emoji';
import { FLUSHING_NSID } from '@/lib/oauth/scopes';
import { getRecord, isRecord, resolveDidToHandleCached, resolveHandleToDid } from '@/lib/pds';

/**
 * Server-only, stated at runtime for the reason `src/lib/pds.ts` states it: a
 * client component that imports this typechecks, bundles and ships, and the
 * mistake surfaces only in the browser. It surfaces badly, too — Next inlines
 * `NEXT_PUBLIC_*` and nothing else, so `SUPABASE_SERVICE_ROLE_KEY` would read
 * as `undefined` and the guard below it would take the no-credentials branch,
 * turning a security mistake into a silent "no data" that looks like an empty
 * profile. `server-only` is the usual package for this and this build adds no
 * dependencies, so the check is spelled out and names the file.
 */
if (typeof window !== 'undefined') {
  throw new Error('src/lib/og-data.ts is server-only and must not be imported by client code');
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

/**
 * Whole-lookup budget. A crawler that waits is a crawler that gives up: Slack
 * and Discord abandon an unfurl after a few seconds, so a card drawn from
 * partial data beats a correct card nobody waits for. Matches the 5s the
 * profile-stats route allows itself for the same outbound hosts.
 */
const OG_BUDGET_MS = 5000;

/**
 * The floor for a believable flush timestamp.
 *
 * `created_at` is client-declared and is not sanitised on the way into the
 * index — one live row claims the year 1 AD, and the SQL functions repair that
 * against `indexed_at` in a CTE this file does not go through, because it reads
 * the row directly. "1 January 1" printed under someone's flush reads as a bug
 * in the card rather than as bad data in the record, so an implausible
 * timestamp is dropped and the card simply omits the date.
 */
const EARLIEST_PLAUSIBLE_FLUSH_MS = Date.UTC(2020, 0, 1);

/** Record keys are `[A-Za-z0-9._~:-]`; anything else cannot address a record. */
const RKEY_PATTERN = /^[A-Za-z0-9._~:-]{1,512}$/;

/* -------------------------------------------------------------------------- */
/* Card chrome                                                                */
/* -------------------------------------------------------------------------- */

/** 1200x630 is what unfurl consumers crop to; both routes export it as `size`. */
export const OG_SIZE = { width: 1200, height: 630 };

/**
 * Squish, restated as literals.
 *
 * satori resolves no CSS custom properties — `var(--panel)` reaches it as an
 * unparseable colour and the element renders with no background at all — so the
 * design system cannot be referenced here by name. **Every value below is a
 * copy of a named token from `src/app/globals.css` and has to be changed with
 * it**; the token each one came from is written beside it.
 *
 * A PNG cannot answer `prefers-color-scheme`, so there is no dark variant to
 * pick: the card carries the light theme and is opaque edge to edge, so that it
 * reads as a card sitting on a dark Slack or Bluesky surface rather than as
 * text bleeding into it. Contrast is checked against `panel`, which is the only
 * background any of this text ever has, and the ratios are the ones globals.css
 * states for the same pairings.
 */
export const OG_PALETTE = {
  /** --sky-soft, the page ground. */
  ground: '#dceefb',
  /** --panel, the card face. */
  panel: '#ffffff',
  /** --ink. 8.59:1 on --panel. */
  ink: '#1b4f7a',
  /** --ink-3, timestamps and secondary lines. 5.45:1 on --panel. */
  inkSoft: '#4b6e82',
  /** --sky-text, the handle. 5.39:1 on --panel. */
  accent: '#1f6fa8',
  /** --sky-soft again, as a chip fill. --ink on it is 7.26:1. */
  chip: '#dceefb',
  /** --shadow-tint. Rule 4: the offset is a blue tint, never grey or black. */
  shadow: 'rgba(27, 79, 122, 0.15)',
  /** --bevel, the inset top light every raised surface carries. */
  bevel: 'rgba(255, 255, 255, 0.9)',
};

/**
 * --em-a-2, --em-b-2, --em-a-1, --em-b-1, --em-a-3, --em-b-3, in the order the
 * feed's `[data-tone]` rules deal them out. Fills only: the emoji glyph sits on
 * them and nothing else ever does, so they are chosen for cheer rather than for
 * contrast, exactly as in the app.
 */
const OG_WELL_TONES = ['#5badf0', '#ff9877', '#7fc4f5', '#ffb99f', '#3e90d2', '#e5714e'];

/**
 * --wall, verbatim — the tiled bathroom wall behind every page. Regenerate with
 * `scripts/generate-wall.mjs` if the palette moves, and paste the light-theme
 * value back here.
 *
 * satori decodes a `data:image/svg+xml` background and hands it to resvg as a
 * nested image, so this is the same tile the site paints rather than an
 * approximation of it.
 */
const OG_WALL =
  'url("data:image/svg+xml,%3Csvg%20xmlns%3D\'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg\'%20width%3D\'80\'%20height%3D\'80\'%3E%3Cdefs%3E%3ClinearGradient%20id%3D\'f\'%20x1%3D\'0\'%20y1%3D\'0\'%20x2%3D\'0\'%20y2%3D\'1\'%3E%3Cstop%20offset%3D\'0\'%20stop-color%3D\'%23e4f2fc\'%2F%3E%3Cstop%20offset%3D\'0.62\'%20stop-color%3D\'%23dfeffb\'%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Crect%20width%3D\'80\'%20height%3D\'80\'%20fill%3D\'%23d6e9f7\'%2F%3E%3Crect%20x%3D\'14\'%20y%3D\'14\'%20width%3D\'52\'%20height%3D\'52\'%20rx%3D\'9\'%20fill%3D\'url(%23f)\'%20transform%3D\'rotate(45%2040%2040)\'%2F%3E%3Crect%20x%3D\'-26\'%20y%3D\'-26\'%20width%3D\'52\'%20height%3D\'52\'%20rx%3D\'9\'%20fill%3D\'%23ddeefb\'%20transform%3D\'rotate(45%200%200)\'%2F%3E%3Crect%20x%3D\'54\'%20y%3D\'-26\'%20width%3D\'52\'%20height%3D\'52\'%20rx%3D\'9\'%20fill%3D\'%23ddeefb\'%20transform%3D\'rotate(45%2080%200)\'%2F%3E%3Crect%20x%3D\'-26\'%20y%3D\'54\'%20width%3D\'52\'%20height%3D\'52\'%20rx%3D\'9\'%20fill%3D\'%23ddeefb\'%20transform%3D\'rotate(45%200%2080)\'%2F%3E%3Crect%20x%3D\'54\'%20y%3D\'54\'%20width%3D\'52\'%20height%3D\'52\'%20rx%3D\'9\'%20fill%3D\'%23ddeefb\'%20transform%3D\'rotate(45%2080%2080)\'%2F%3E%3C%2Fsvg%3E")';

/**
 * --cap-well, verbatim: the domed glass cap that ends in a hard shine line,
 * the bounce light along the underside, and the off-centre porcelain
 * highlight. It is what makes a round well read as glazed rather than as a
 * flat disc, and satori renders all three layers.
 *
 * The alphas are the light theme's --cap-hi (0.48), --bounce-a (0.42 of that,
 * so 0.2016) and --well-a (0.7); the geometry is --well-curve (78%) with
 * --cap-ry / --cap-cy (59% / -14%).
 *
 * Two things satori's gradient parser rejects, both of which the CSS is
 * written the long way round to avoid: a bare `0` stop position, and the
 * `<colour> 0% 24%` double-position shorthand. Every stop below therefore
 * carries an explicit %, and the flat hold at the top of the cap is spelled
 * as two stops of the same colour. Keep it that way — the failure is a
 * throw at render time, which in an OG route means no image at all.
 */
const OG_CAP_WELL =
  'radial-gradient(78% 59% at 50% -14%, rgba(255, 255, 255, 0.48) 0%, rgba(255, 255, 255, 0.48) 24%, rgba(255, 255, 255, 0.24) 97%, rgba(255, 255, 255, 0) 98%), radial-gradient(115% 42% at 50% 116%, rgba(255, 255, 255, 0.2016), rgba(255, 255, 255, 0) 72%), radial-gradient(130% 100% at 30% 20%, rgba(255, 255, 255, 0.7), rgba(255, 255, 255, 0) 58%)';

/**
 * Geometry, at twice the app's own numbers.
 *
 * The card is 1128px across where the widest thing in the app is a ~640px
 * column, so every radius and offset is doubled and the wall tile with them:
 * --r-xl 28 -> 56, --sh-3's 6px offset -> 12, the 40px tile -> 80. Holding the
 * literal token values instead would draw a 28px radius on a box four times the
 * width it was chosen for, which is the sharp-rectangle-in-a-round-app problem
 * this port exists to fix.
 *
 * The emoji well is the exception. In the feed it is a 44px chip on --sh-1; at
 * 300px across, a 4px offset is a hairline, so it takes the next step up the
 * scale (--sh-2, doubled) to sit the same distance off the page.
 */
const OG_CARD_RADIUS = 56;
const OG_CARD_SHADOW = `0 12px 0 ${OG_PALETTE.shadow}`;
const OG_WELL_SIZE = 300;
/** Comfortably past the 200px floor, and the well leaves it a 40px ring. */
const OG_WELL_EMOJI_SIZE = 220;

/**
 * The two boxes every card is built from.
 *
 * Both are explicitly `display: flex`: satori implements flexbox and nothing
 * else, and a container it finds with several children and no explicit display
 * throws rather than guessing — which in an OG route means no image at all.
 *
 * Rule 2 — no outlines. The card had a `2px solid` border and now has none: its
 * shape is the hard offset underneath it, which is also what lifts it off the
 * tile. The bottom padding is deeper than the top so the offset has ground to
 * fall on rather than running off the canvas.
 */
export const OG_STYLES: { page: CSSProperties; card: CSSProperties } = {
  page: {
    width: '100%',
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: OG_PALETTE.ground,
    backgroundImage: OG_WALL,
    backgroundSize: '80px 80px',
    backgroundRepeat: 'repeat',
    padding: '36px 36px 48px',
  },
  card: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    backgroundColor: OG_PALETTE.panel,
    borderRadius: OG_CARD_RADIUS,
    padding: 44,
    boxShadow: OG_CARD_SHADOW,
    // The card is the last box in the tree that can absorb an overlong line, so
    // clipping stops here rather than spilling past the rounded corner.
    overflow: 'hidden',
  },
};

/* -------------------------------------------------------------------------- */
/* Brand assets                                                               */
/* -------------------------------------------------------------------------- */

interface BrandAsset {
  name: string;
  /** Intrinsic pixels, so a card asking for a height gets an unsquashed width. */
  width: number;
  height: number;
  read: () => Buffer;
}

/**
 * The two halves of the logo.
 *
 * Each path is written out in full at its own call site rather than joined from
 * a variable. Next builds a serverless bundle by tracing the source statically,
 * and `join(process.cwd(), 'public', someVariable)` is not a path it can follow
 * — the PNGs would be left out of the deployment and every card would quietly
 * take the degraded branch below. Two literal reads are cheap; a silently
 * logo-less card is not. `outputFileTracingIncludes` in next.config.js is the
 * belt to this pair of braces if they ever do go missing.
 *
 * Update the dimensions if the artwork is redrawn at a different aspect.
 */
const WORDMARK: BrandAsset = {
  name: 'flushes-wordmark.png',
  width: 1977,
  height: 408,
  read: () => readFileSync(join(process.cwd(), 'public', 'flushes-wordmark.png')),
};

const ROLL: BrandAsset = {
  name: 'flushes-roll.png',
  width: 575,
  height: 640,
  read: () => readFileSync(join(process.cwd(), 'public', 'flushes-roll.png')),
};

/**
 * A brand asset -> a `data:` URI, or `null` if the file could not be read.
 *
 * decoy is an Adobe Typekit webfont: `ImageResponse` cannot be handed a webfont
 * by URL without fetching it per render, and satori needs the binary regardless.
 * So the wordmark PNG *is* how the card carries the brand typeface — everything
 * else on the card sets in the Noto Sans that `ImageResponse` bundles.
 *
 * Read from disk rather than fetched: the card must not depend on the site being
 * up to draw the site's own logo. Cached at module scope because the bytes never
 * change within a deploy and base64 of 48KB on every crawl is pure waste.
 *
 * The failure is cached too. A miss here is structural — the file is either in
 * the bundle or it is not — so retrying it on every request buys a failed
 * `readFileSync` per unfurl and nothing else. Null is a supported answer
 * everywhere it is used: the card drops the mark and still renders, because a
 * card that throws costs every link ever posted its preview.
 */
const brandAssets = new Map<string, string | null>();

function brandAssetUri(asset: BrandAsset): string | null {
  const cached = brandAssets.get(asset.name);
  if (cached !== undefined) return cached;

  let uri: string | null = null;
  try {
    uri = `data:image/png;base64,${asset.read().toString('base64')}`;
  } catch (error) {
    console.error(
      `[og] brand asset ${asset.name} could not be read; card will render without it`,
      error,
    );
  }

  brandAssets.set(asset.name, uri);
  return uri;
}

function brandImage(asset: BrandAsset, height: number): ReactElement | null {
  const src = brandAssetUri(asset);
  if (!src) return null;

  return createElement('img', {
    src,
    width: Math.round((asset.width / asset.height) * height),
    height,
    style: { flexShrink: 0 },
  });
}

/**
 * The wordmark, for the bottom-left of a card. Null when the PNG is unreadable,
 * which every caller renders around rather than falling over.
 */
export function ogWordmark(height = 60): ReactElement | null {
  return brandImage(WORDMARK, height);
}

/** The roll mark — the other half of the lockup. Null on the same terms. */
export function ogRollMark(height = 64): ReactElement | null {
  return brandImage(ROLL, height);
}

/**
 * The emoji in its glazed round well, as the feed draws it: a tone from the six
 * fills, the porcelain cap over it, sitting on a hard blue offset.
 *
 * `toneKey` is hashed by the same `toneFor` the feed uses, so a flush wears the
 * same colour in its unfurl as it does in the timeline. Shared between the two
 * cards rather than written twice, because two copies of a 300px hero is how the
 * two cards drift apart.
 */
export function ogEmojiWell(emoji: string, toneKey: string): ReactElement {
  return createElement(
    'div',
    {
      style: {
        display: 'flex',
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        width: OG_WELL_SIZE,
        height: OG_WELL_SIZE,
        borderRadius: 999,
        backgroundColor: OG_WELL_TONES[toneFor(toneKey) % OG_WELL_TONES.length],
        backgroundImage: OG_CAP_WELL,
        boxShadow: `0 8px 0 ${OG_PALETTE.shadow}, inset 0 2px 0 ${OG_PALETTE.bevel}`,
        fontSize: OG_WELL_EMOJI_SIZE,
        lineHeight: 1,
      },
    },
    emoji,
  );
}

/**
 * How an identity is written on a card.
 *
 * Handles get their `@`; a DID does not, because `@did:plc:v7iqoi...` is not a
 * thing anyone can type back into a search box. Both are cut to a fixed budget
 * so a 253-character handle — the protocol's actual ceiling — cannot push the
 * wordmark off the canvas.
 */
export function ogIdentityLabel(identity: string, maxCodePoints = 26): string {
  // The `@` is stripped before it is added back because this is also handed raw
  // URL segments — `/profile/@alice.example` is a link people really do paste,
  // and it would otherwise render as `@@alice.example`.
  const bare = identity.trim().replace(/^@+/, '');
  const label = bare.startsWith('did:') ? bare : `@${bare}`;
  return truncateOgText(label, maxCodePoints);
}

/**
 * Cut `value` to `maxCodePoints`, collapsing whitespace.
 *
 * Code points rather than UTF-16 units: slicing a string by index splits
 * surrogate pairs, and half an emoji is a lone surrogate that satori renders as
 * a replacement box in the middle of the headline. Whitespace collapses because
 * record text is untrusted — 200 newlines is a valid flush body and would
 * otherwise be laid out as 200 empty lines, pushing everything else out of
 * frame.
 *
 * Code points are not graphemes, so a ZWJ sequence cut at the boundary breaks
 * into its component emoji rather than vanishing. That is a cosmetic edge on a
 * truncated string, and it avoids a second grapheme segmenter in a third file.
 */
export function truncateOgText(value: string, maxCodePoints: number): string {
  const collapsed = value.replace(/\s+/g, ' ').trim();
  const points = Array.from(collapsed);
  if (points.length <= maxCodePoints) return collapsed;
  return `${points.slice(0, Math.max(maxCodePoints - 1, 1)).join('')}…`;
}

/**
 * The card shown when there is nothing to say: no such handle, no such flush,
 * an index we could not reach, or a flush the content filter rejected.
 *
 * Deliberately anonymous. The handle from the URL is right there and could be
 * printed, but a card reading "@nobody.invalid on Flushes" asserts an account
 * exists that we just failed to find — and the same card is what a filtered
 * flush falls back to, where naming the author is worse still.
 *
 * It is the whole lockup — roll above wordmark — because this is the one card
 * with no data to lay out, so the logo can simply be the picture. It also asks
 * satori for no glyph it has to fetch: the 🚽 that used to sit here came from
 * the twemoji CDN, which is the one thing on a fallback card that can fail.
 *
 * Built with `createElement` because this module is `.ts`: both routes need the
 * identical card and a copy in each of them is how the two of them drift.
 */
export function genericOgCard(): ReactElement {
  return brandCard(true);
}

function brandCard(withAssets: boolean): ReactElement {
  const roll = withAssets ? ogRollMark(216) : null;
  const wordmark = withAssets ? ogWordmark(104) : null;

  return createElement(
    'div',
    { style: OG_STYLES.page },
    createElement(
      'div',
      {
        style: {
          ...OG_STYLES.card,
          alignItems: 'center',
          justifyContent: 'center',
          gap: 28,
        },
      },
      roll,
      wordmark,
      // Only when the PNG could not be read. The mark is the word, so setting it
      // again underneath would be a stutter — this is the stand-in, not a label.
      wordmark
        ? null
        : createElement(
            'div',
            { style: { display: 'flex', fontSize: 104, color: OG_PALETTE.ink } },
            'Flushes',
          ),
      createElement(
        'div',
        { style: { display: 'flex', fontSize: 52, color: OG_PALETTE.accent } },
        'flushes.app',
      ),
    ),
  );
}

/**
 * A card that has real data behind it. Ten minutes at the CDN, an hour of
 * serving the old one while the new one renders — a flush's text can change
 * (the composer allows edits) so this is not immutable, but it changes rarely
 * enough that every crawler should not be re-rendering it.
 */
const CARD_CACHE_CONTROL = 'public, max-age=0, s-maxage=600, stale-while-revalidate=3600';

/**
 * A card we fell back to. One minute, and never the year that `ImageResponse`
 * would have applied on its own (`immutable, max-age=31536000`): the generic
 * card is drawn whenever the index lags, plc.directory is slow or the budget
 * above runs out, and pinning *that* answer to a permalink for a year would
 * outlast the outage that caused it by several hundred thousand times.
 */
const PLACEHOLDER_CACHE_CONTROL = 'public, max-age=0, s-maxage=60';

/**
 * Render a card to a PNG response, with a floor under it.
 *
 * The PNG is buffered rather than streamed, which costs nothing — `ImageResponse`
 * rasterises the whole image before it emits a byte — and buys two things that
 * matter here. First, a render that fails becomes a caught error instead of a
 * stream that errors halfway to the crawler: satori's emoji loader fetches the
 * glyph SVG from a CDN and, unlike its font loader two lines below it, has no
 * try/catch, so one unreachable jsdelivr would otherwise take out every card
 * that contains an emoji — which is all of them. The retry drops to a wordmark
 * card that asks satori for no images at all. Second, buffering hands back the
 * `Cache-Control` header, which `ImageResponse` otherwise sets to a year.
 */
export async function renderOgCard(
  card: ReactElement,
  { hasData }: { hasData: boolean },
): Promise<Response> {
  const rendered = await renderPng(card);
  if (rendered) {
    return pngResponse(rendered, hasData ? CARD_CACHE_CONTROL : PLACEHOLDER_CACHE_CONTROL);
  }

  const wordmark = await renderPng(brandCard(false));
  if (wordmark) return pngResponse(wordmark, PLACEHOLDER_CACHE_CONTROL);

  // Nothing left to try: a card of one string in the bundled font failed, so
  // the renderer itself is broken. Answering 500 rather than throwing keeps the
  // stack trace out of the response and, more usefully, keeps `no-store` on it
  // so the CDN does not hold the failure once the deploy is fixed.
  console.error('[og] both the card and the wordmark fallback failed to render');
  return new Response(null, { status: 500, headers: { 'Cache-Control': 'no-store' } });
}

async function renderPng(card: ReactElement): Promise<ArrayBuffer | null> {
  try {
    const response = new ImageResponse(card, {
      ...OG_SIZE,
      // Without this a 🚽 is a tofu box, which is most of the card gone. The
      // fonts stay as they ship: `ImageResponse` embeds Noto Sans, and fetching
      // a webfont per render would add a network round trip to the critical
      // path of every unfurl for a typeface nobody sees at thumbnail size.
      emoji: 'twemoji',
    });
    return await response.arrayBuffer();
  } catch (error) {
    console.error('[og] card render failed', error);
    return null;
  }
}

function pngResponse(body: ArrayBuffer, cacheControl: string): Response {
  return new Response(body, {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': cacheControl },
  });
}

/* -------------------------------------------------------------------------- */
/* Identity                                                                   */
/* -------------------------------------------------------------------------- */

interface OgIdentity {
  did: string;
  /** Verified handle, or null when only the DID could be established. */
  handle: string | null;
}

/**
 * Both card routes are addressed by `[handle]`, and both accept a DID there
 * because `/profile/[handle]` already does (its page falls back to "Profile"
 * for a `did:` segment) and because feed rows whose handle the firehose never
 * learned link out as the literal string `unknown`.
 *
 * The shape check is not decoration: without it every crawl of a mistyped or
 * fuzzed URL costs two outbound requests to plc.directory and the AppView, and
 * whatever junk was in the path ends up set in 52px type on an image we serve.
 */
function normaliseIdentifier(raw: string): string | null {
  const trimmed = raw.trim().replace(/^@+/, '');
  if (!trimmed || trimmed.length > 253) return null;

  // DIDs are case-sensitive, so unlike a handle this one is not lowercased.
  if (trimmed.startsWith('did:')) {
    return /^did:[a-z0-9]+:[A-Za-z0-9._:%-]+$/.test(trimmed) ? trimmed : null;
  }

  const handle = trimmed.toLowerCase();
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(handle)
    ? handle
    : null;
}

/**
 * URL segment -> the DID that owns the records, plus the handle to print.
 *
 * A handle is only used as a label after it has resolved to a DID, and a DID's
 * handle comes back through the bidirectionally-verified lookup in `pds.ts`,
 * so the card never prints an identity the DID document merely claims.
 */
async function resolveIdentity(
  identifier: string,
  signal: AbortSignal,
): Promise<OgIdentity | null> {
  if (identifier.startsWith('did:')) {
    return { did: identifier, handle: await resolveDidToHandleCached(identifier, signal) };
  }

  const did = await resolveHandleToDid(identifier, signal);
  return did ? { did, handle: identifier } : null;
}

/* -------------------------------------------------------------------------- */
/* Flush card data                                                            */
/* -------------------------------------------------------------------------- */

export interface OgFlush {
  /**
   * `at://<did>/im.flushing.right.now/<rkey>`. Carried purely so the card can
   * hash it for the emoji well's fill, the way the feed hashes the same URI —
   * which is what makes a flush the same colour in its unfurl as in the
   * timeline. See `lib/emoji-tone.ts`.
   */
  uri: string;
  /** The flush body. May be empty: the lexicon does not require characters. */
  text: string;
  /** Always one of `FLUSH_EMOJIS`; an unrecognised stored value becomes 🚽. */
  emoji: string;
  /** Handle without the `@`, or the bare DID when no handle could be verified. */
  handle: string;
  /**
   * ISO 8601, or null when the stored timestamp was not usable. Null rather
   * than a placeholder date: the card drops the line instead of printing a
   * confident lie about when someone flushed.
   */
  createdAt: string | null;
}

/**
 * The flush behind `/flush/<handle>/<rkey>`, or null if there isn't one we can
 * show.
 *
 * Index first, then the author's own PDS — the firehose consumer lags by
 * seconds and a permalink is most likely to be crawled in exactly those
 * seconds, when it has just been posted and shared. A flush that fails the
 * content filter is a null too, not a redacted card: the permalink page 404s on
 * the same condition, and an unfurl is a wider audience than the page.
 */
export async function getFlushForOg(handle: string, rkey: string): Promise<OgFlush | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), OG_BUDGET_MS);

  try {
    const identifier = normaliseIdentifier(handle);
    if (!identifier || !RKEY_PATTERN.test(rkey)) return null;

    const identity = await resolveIdentity(identifier, controller.signal);
    if (!identity) return null;

    const uri = `at://${identity.did}/${FLUSHING_NSID}/${rkey}`;
    const source =
      (await flushFromIndex(uri, controller.signal)) ??
      (await flushFromPds(identity.did, rkey, controller.signal));
    if (!source) return null;

    // Hidden-tier content (hate speech, spam) makes the whole flush a 404;
    // profanity comes back asterisked. `source` may have come straight off a
    // PDS with nothing else between it and an unfurl card, so this is the only
    // gate on that path.
    const text = moderateText(source.text);
    if (text === null) return null;

    return {
      uri,
      text,
      emoji: toFlushEmoji(source.emoji),
      handle: identity.handle ?? identity.did,
      createdAt: source.createdAt,
    };
  } catch (error) {
    // Unreachable by design — every call above returns null on failure — so
    // reaching it means something new started throwing and the log is how we
    // find out, since the card itself degrades silently.
    console.error('[og] flush lookup failed', error);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

interface FlushSource {
  text: string;
  emoji: string;
  createdAt: string | null;
}

async function flushFromIndex(uri: string, signal: AbortSignal): Promise<FlushSource | null> {
  // No credentials (CI, a local checkout without a .env): fall through to the
  // PDS, which needs none. The API routes answer with shaped mock data in this
  // case; a card must not, because invented numbers and invented text on an
  // image are indistinguishable from real ones once they are in a Slack channel.
  if (!supabaseUrl || !supabaseKey) return null;

  const supabase = createClient(supabaseUrl, supabaseKey);
  const { data, error } = await supabase
    .from('flushing_records')
    .select('text, emoji, created_at, indexed_at')
    .eq('uri', uri)
    .limit(1)
    .abortSignal(signal);

  if (error || !Array.isArray(data) || data.length === 0) return null;

  const row: unknown = data[0];
  if (!isRecord(row)) return null;
  // `text` is nullable in the table, and a row that lost it is an ingest gap
  // rather than a flush someone posted blank — returning '' here would paint a
  // textless card while the author's own repo still has the words in it, so the
  // row is treated as a miss and the PDS gets asked.
  if (typeof row.text !== 'string') return null;

  return {
    text: row.text,
    emoji: typeof row.emoji === 'string' ? row.emoji : DEFAULT_FLUSH_EMOJI,
    // `indexed_at` is the server's own clock and is the same repair the SQL
    // functions apply, so a flush dated year 1 AD still gets a plausible date.
    createdAt: usableTimestamp(row.created_at, row.indexed_at),
  };
}

async function flushFromPds(
  did: string,
  rkey: string,
  signal: AbortSignal,
): Promise<FlushSource | null> {
  const record = await getRecord(did, FLUSHING_NSID, rkey, signal);
  if (!record || !isRecord(record.value)) return null;

  const value = record.value;
  if (typeof value.text !== 'string') return null;

  return {
    text: value.text,
    emoji: typeof value.emoji === 'string' ? value.emoji : DEFAULT_FLUSH_EMOJI,
    createdAt: usableTimestamp(value.createdAt),
  };
}

/** The first candidate that parses to a date this app could have produced. */
function usableTimestamp(...candidates: unknown[]): string | null {
  // A day of slack for a client whose clock runs fast, which is common enough
  // that rejecting it would drop the date from perfectly ordinary flushes.
  const ceiling = Date.now() + 24 * 60 * 60 * 1000;

  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const ms = Date.parse(candidate);
    if (Number.isNaN(ms) || ms < EARLIEST_PLAUSIBLE_FLUSH_MS || ms > ceiling) continue;
    return new Date(ms).toISOString();
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Profile card data                                                          */
/* -------------------------------------------------------------------------- */

export interface OgProfile {
  /** Handle without the `@`, or the bare DID when no handle could be verified. */
  handle: string;
  totalCount: number;
  currentStreak: number;
  /** Their most-used allowed emoji, or 🚽 when they have not flushed yet. */
  topEmoji: string;
}

/**
 * The numbers behind `/profile/<handle>`, or null if we could not get them.
 *
 * A handle that resolves but has never flushed is *not* null — the RPC answers
 * with the zero-valued object for a DID it has never seen, and "0 flushes" is a
 * true and useful thing for a card to say about a real account. Null is
 * reserved for not knowing.
 */
export async function getProfileForOg(handle: string): Promise<OgProfile | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), OG_BUDGET_MS);

  try {
    const identifier = normaliseIdentifier(handle);
    if (!identifier) return null;
    // Same reasoning as the flush card: with no database the honest answer is
    // the generic card, not a plausible-looking number nobody can trace.
    if (!supabaseUrl || !supabaseKey) return null;

    const identity = await resolveIdentity(identifier, controller.signal);
    if (!identity) return null;

    const supabase = createClient(supabaseUrl, supabaseKey);
    const { data, error } = await supabase
      .rpc('get_flusher_profile_stats', { p_did: identity.did })
      .abortSignal(controller.signal);

    if (error || !isRecord(data)) return null;

    return {
      handle: identity.handle ?? identity.did,
      totalCount: countFrom(data.totalCount),
      currentStreak: countFrom(data.currentStreak),
      topEmoji: topAllowedEmoji(data.emojiStats),
    };
  } catch (error) {
    console.error('[og] profile lookup failed', error);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/** jsonb out of Postgres is `unknown` here, and a card cannot render a NaN. */
function countFrom(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * The most-used emoji the app still recognises.
 *
 * `emojiStats` arrives ordered by count, but record bodies are untrusted and
 * the index does hold emoji that were never in the palette, so the first
 * *allowed* entry wins rather than the first entry — otherwise someone posting
 * an arbitrary glyph enough times gets it printed 200px tall on their card.
 */
function topAllowedEmoji(value: unknown): string {
  if (!Array.isArray(value)) return DEFAULT_FLUSH_EMOJI;

  for (const entry of value) {
    if (!isRecord(entry)) continue;
    if (typeof entry.emoji === 'string' && isAllowedEmoji(entry.emoji)) return entry.emoji;
  }
  return DEFAULT_FLUSH_EMOJI;
}
