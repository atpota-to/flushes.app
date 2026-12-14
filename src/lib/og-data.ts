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
import type { DayCount } from '@/lib/types/stats';

/**
 * Server-only, stated at runtime for the reason `src/lib/pds.ts` states it: a
 * client component that imports this typechecks, bundles and ships, and the
 * mistake surfaces only in the browser. It surfaces badly, too — Next inlines
 * `NEXT_PUBLIC_*` and nothing else, so `SUPABASE_SECRET_KEY` would read
 * as `undefined` and the guard below it would take the no-credentials branch,
 * turning a security mistake into a silent "no data" that looks like an empty
 * profile. `server-only` is the usual package for this and this build adds no
 * dependencies, so the check is spelled out and names the file.
 */
if (typeof window !== 'undefined') {
  throw new Error('src/lib/og-data.ts is server-only and must not be imported by client code');
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
// The new secret key (sb_secret_...) first; the legacy service_role JWT is the fallback.
const supabaseKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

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

/**
 * The families the cards set in. `OG_FONT_FAMILY` is the text face; figures ask
 * for `OG_FIGURE_FAMILY` by name and fall back to the text face if that file is
 * the one that went missing.
 */
export const OG_FONT_FAMILY = 'Nunito';
export const OG_FIGURE_FAMILY = 'Flushes Figures';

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
  /** --panel-2, the recessed fill under a resting nav pill. */
  panel2: '#f6fbff',
  /** --ink. 8.59:1 on --panel. */
  ink: '#1b4f7a',
  /** --ink-2, the label on a resting pill. 6.88:1 on --panel. */
  ink2: '#2f5f7d',
  /** --ink-3, timestamps and secondary lines. 5.45:1 on --panel. */
  inkSoft: '#4b6e82',
  /** --sky-text, the handle. 5.39:1 on --panel. */
  accent: '#1f6fa8',
  /** --sky, the logo blue. A ground and a fill, never text. */
  sky: '#5badf0',
  /** --sky-shadow, the hard offset under a sky-filled pill. */
  skyShadow: '#3b8ccb',
  /** --on-sky, the label on a --sky fill. 5.23:1; white would be 2.42:1. */
  onSky: '#0e3555',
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
 * --cap and --sheen, verbatim: the glass cap an interactive pill carries, and
 * the flat sheen a panel takes.
 *
 * The cap is a dome — `--cap-curve` (112%) by `--cap-ry` (59%) centred at
 * `--cap-cy` (-14%), which is above the element's top edge, so the top edge is
 * already 24% along the radius and full `--cap-hi` is held to there rather than
 * to 0%. `--sheen` stays straight while the cap bends, which is why a panel
 * gets one and a pill the other: a dome drawn across a 1000px panel is a
 * horizon line through the middle of it, not a highlight.
 *
 * Same two parser traps as `OG_CAP_WELL`, and the same answer: satori rejects a
 * bare `0` stop position and the `<colour> 0% 24%` double-position shorthand,
 * so every stop carries an explicit % and the flat hold at the top of the dome
 * is spelled as two stops of the same colour. The failure is a throw at render
 * time, which in an OG route means no image at all.
 */
const OG_CAP =
  'radial-gradient(112% 59% at 50% -14%, rgba(255, 255, 255, 0.48) 0%, rgba(255, 255, 255, 0.48) 24%, rgba(255, 255, 255, 0.24) 97%, rgba(255, 255, 255, 0) 98%), linear-gradient(180deg, rgba(255, 255, 255, 0.15), rgba(255, 255, 255, 0) 52%)';
const OG_SHEEN =
  'linear-gradient(180deg, rgba(255, 255, 255, 0.264) 0%, rgba(255, 255, 255, 0.144) 45%, rgba(255, 255, 255, 0) 46%), linear-gradient(180deg, rgba(255, 255, 255, 0.15), rgba(255, 255, 255, 0) 52%)';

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

/**
 * How much of a well the glyph inside it takes.
 *
 * The feed sets a --text-xl glyph (22px) in a 44px disc, so the picture is
 * exactly half the porcelain. The first version of these cards ran a 220px
 * glyph in a 300px well — 73% — and the well read as a balloon with a picture
 * stretched over it rather than as the app's chip made large. Wells here are
 * sized against the text beside them and take their glyph from this ratio, a
 * touch over the feed's so the emoji still carries at thumbnail size.
 */
const OG_WELL_GLYPH_RATIO = 0.52;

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
    // Tighter than the 36/48 the single-panel card used: this page carries the
    // navigation bar as well as the panel, and the wall only has to read as a
    // margin around the app rather than as a mount around one card.
    padding: '28px 28px 36px',
    fontFamily: OG_FONT_FAMILY,
    fontWeight: 700,
  },
  card: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    backgroundColor: OG_PALETTE.panel,
    backgroundImage: OG_SHEEN,
    borderRadius: OG_CARD_RADIUS,
    padding: 44,
    boxShadow: OG_CARD_SHADOW,
    // The card is the last box in the tree that can absorb an overlong line, so
    // clipping stops here rather than spilling past the rounded corner.
    overflow: 'hidden',
  },
};

/* -------------------------------------------------------------------------- */
/* The app's own furniture                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Both cards are a picture of the site: the floating navigation pill across the
 * top, then one of the app's own panels under it. A reader who follows the link
 * arrives somewhere they have already seen, which is more than a card carrying
 * the same content in an arrangement that exists nowhere else can do.
 *
 * The pill is `NavigationBar`'s: --panel on --sh-2 at --r-xl, doubled like the
 * rest of the geometry. What the bar carries is who the card is about on the
 * left and the lockup on the right.
 *
 * The right-hand end held Feed / Stats / About, which is what the bar really
 * carries. Three destinations nobody can click were paying for themselves in
 * card space twice over: the width they took, and the row underneath that then
 * had to introduce the handle. The identity moved up here, that row went, and
 * everything below gained its height — which on the profile card is most of a
 * contribution graph.
 *
 * Identity leads and the lockup sits at the end, which is the opposite of the
 * bar on screen. On the site itself the wordmark is the way home and belongs
 * where a reader reaches first; on a card there is nowhere to go, the subject is
 * what the reader came for, and the logo is the signature at the end of it.
 *
 * Only the two cards that are ABOUT somebody draw this. The site card has no
 * subject to introduce and nothing under a bar but itself, so it carries the
 * lockup directly and skips the chrome — a simulated navigation bar around the
 * site's own name is set dressing, and it costs the tagline the room to be the
 * size it should be.
 */
export function ogNavPill(identity: ReactElement): ReactElement {
  return createElement(
    'div',
    {
      style: {
        display: 'flex',
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: OG_PALETTE.panel,
        backgroundImage: OG_SHEEN,
        borderRadius: 44,
        padding: '18px 28px',
        boxShadow: `0 8px 0 ${OG_PALETTE.shadow}, inset 0 2px 0 ${OG_PALETTE.bevel}`,
      },
    },
    // Never allowed to shrink the lockup: a 253-character handle is legal, and
    // a flexible logo would be squeezed to a smear before the identity beside
    // it gave up a pixel. The handle is cut by `ogIdentityLabel` instead.
    createElement(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 16, flexShrink: 0 } },
      identity,
    ),
    ogLockup(44),
  );
}

/**
 * Who a card is about, for the right-hand end of the navigation pill: the
 * handle, optionally behind the well it wears elsewhere in the app.
 *
 * The profile card passes its well — the top emoji is a property of the person,
 * so it belongs beside their name. The flush card does not: its well holds the
 * emoji of the flush being shown, which belongs to the record and is already in
 * the row below. Two wells on one card, holding different glyphs for different
 * reasons, is a card asking to be misread.
 */
export function ogNavIdentity(handle: string, well?: ReactElement | null): ReactElement {
  return createElement(
    'div',
    { style: { display: 'flex', alignItems: 'center', gap: 16, flexShrink: 0 } },
    well ?? null,
    createElement(
      'div',
      {
        style: {
          display: 'flex',
          fontSize: 36,
          fontWeight: 800,
          color: OG_PALETTE.accent,
        },
      },
      ogIdentityLabel(handle, 26),
    ),
  );
}

/**
 * The wordmark and the roll together, in the order the navigation bar sets
 * them. The roll runs a little taller than the wordmark because it is drawn to
 * the same optical size in the bar.
 *
 * It is on every card now. The roll is half the logo and used to appear only on
 * the generic fallback, so the one thing an unfurl reliably showed of the brand
 * was four letters in a typeface nothing else on the card was set in.
 */
export function ogLockup(height: number, gap = 16): ReactElement {
  return createElement(
    'div',
    { style: { display: 'flex', alignItems: 'center', gap, flexShrink: 0 } },
    ogWordmark(height),
    ogRollMark(Math.round(height * 1.28)),
  );
}

/**
 * A chip, as the app draws them everywhere: a --sky-soft pill under --ink.
 *
 * `glyph` is set a step larger than the words, the way the masthead's stance
 * chip sets its flag: a symbol at label size is mush at the size these are read.
 *
 * Never given a 🧻. Twemoji's roll and the roll in our own lockup are two
 * different drawings of the same object, and a card carrying both reads as a
 * mistake — so where the lockup is present, which is everywhere, a streak chip
 * is words alone. That is a rule about the roll and not about emoji: the trans
 * flag on the site card is the app's own furniture and is drawn here.
 */
export function ogChip(label: string, fontSize = 32, glyph?: string): ReactElement {
  return createElement(
    'div',
    {
      style: {
        display: 'flex',
        flexShrink: 0,
        alignItems: 'center',
        // No `alignSelf`. It was `flex-start`, from when the chip sat in a
        // column and needed to hug the left — in a row that means the TOP, so
        // the streak badge pinned itself to the top of the figure row and
        // ignored the `alignItems: center` around it. A chip takes its
        // alignment from whatever it is placed in.
        gap: 14,
        borderRadius: 999,
        padding: '12px 28px',
        backgroundColor: OG_PALETTE.chip,
        backgroundImage: OG_CAP,
        fontSize,
        fontWeight: 800,
        color: OG_PALETTE.ink,
      },
    },
    glyph
      ? createElement(
          'div',
          { style: { display: 'flex', fontSize: Math.round(fontSize * 1.2), lineHeight: 1 } },
          glyph,
        )
      : null,
    createElement('div', { style: { display: 'flex' } }, label),
  );
}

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

/* -------------------------------------------------------------------------- */
/* Fonts                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Why the cards carry font binaries at all.
 *
 * `ImageResponse` bundles Noto Sans in a regular face only, and satori will not
 * synthesise a bold — so before this, the cards were the one surface in the app
 * running at 400 while Squish rule 5 ("chunky over fine; weight is what reads
 * as cute") set everything else at 600/700. No amount of layout fixes a card
 * that cannot set a bold.
 *
 * Neither face IS decoy, which is a Typekit webfont and cannot be handed to
 * satori under its licence. Nunito is the stand-in: rounded terminals, a real
 * 700 and 800, and — unlike the Noto Sans subset it replaces — Latin Extended,
 * Cyrillic and Vietnamese, so a flush written outside ASCII draws glyphs rather
 * than tofu. Baloo 2 sets figures only, and ships subset to the twelve
 * characters a formatted count can contain; the full family carries Devanagari
 * and is seventy times the size.
 *
 * Paths are written out in full at each call site for the reason the brand PNGs
 * are: Next traces the serverless bundle statically and cannot follow a path
 * built from a variable. A font left out of the deployment is a card that
 * silently reverts to Noto Sans, which is the exact regression this replaced.
 */
interface FontAsset {
  name: string;
  weight: 400 | 700 | 800;
  read: () => Buffer;
}

const CARD_FONTS: FontAsset[] = [
  {
    name: OG_FONT_FAMILY,
    weight: 700,
    read: () => readFileSync(join(process.cwd(), 'public', 'fonts', 'Nunito-700.ttf')),
  },
  {
    name: OG_FONT_FAMILY,
    weight: 800,
    read: () => readFileSync(join(process.cwd(), 'public', 'fonts', 'Nunito-800.ttf')),
  },
  {
    name: OG_FIGURE_FAMILY,
    weight: 800,
    read: () => readFileSync(join(process.cwd(), 'public', 'fonts', 'Baloo2-800-figures.ttf')),
  },
];

interface LoadedFont {
  name: string;
  data: Buffer;
  weight: 400 | 700 | 800;
  style: 'normal';
}

/**
 * The font set, or `undefined` to let `ImageResponse` use its own Noto Sans.
 *
 * All or nothing, and cached including the failure. A partial set is the worst
 * of the three outcomes: satori has no system fallback, so a card asking for a
 * family that did not load draws its text as replacement boxes — an unreadable
 * card, where dropping the whole set gives a merely lighter one. Read once,
 * because the bytes cannot change within a deploy.
 */
let cardFonts: LoadedFont[] | null | undefined;

function ogFonts(): LoadedFont[] | undefined {
  if (cardFonts !== undefined) return cardFonts ?? undefined;

  try {
    cardFonts = CARD_FONTS.map((font) => ({
      name: font.name,
      data: font.read(),
      weight: font.weight,
      style: 'normal' as const,
    }));
  } catch (error) {
    console.error('[og] card fonts could not be read; falling back to the bundled face', error);
    cardFonts = null;
  }

  return cardFonts ?? undefined;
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
export function ogEmojiWell(emoji: string, toneKey: string, size: number): ReactElement {
  return createElement(
    'div',
    {
      style: {
        display: 'flex',
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        borderRadius: 999,
        backgroundColor: OG_WELL_TONES[toneFor(toneKey) % OG_WELL_TONES.length],
        backgroundImage: OG_CAP_WELL,
        // The offset scales with the disc: the feed's 44px chip sits on --sh-1's
        // 2px, so a well seven times that size on the same 2px would lie flat on
        // the panel instead of sitting above it.
        boxShadow: `0 ${Math.max(4, Math.round(size / 20))}px 0 ${OG_PALETTE.shadow}, inset 0 2px 0 ${OG_PALETTE.bevel}`,
        fontSize: Math.round(size * OG_WELL_GLYPH_RATIO),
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

  // Trailing dots, hyphens and spaces come off before the ellipsis is added.
  // Handles are mostly dots, so the cut lands on one often — and
  // `@benjamin.longwinded.` + `…` renders as a run of four dots, which reads as
  // a typo rather than as a truncation. Trimmed rather than backed up a whole
  // label, so the cut still uses every character it is allowed.
  const cut = points
    .slice(0, Math.max(maxCodePoints - 1, 1))
    .join('')
    .replace(/[\s.\-_]+$/u, '');

  return `${cut || points.slice(0, 1).join('')}…`;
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
  const rendered = await renderPng(card, ogFonts());
  if (rendered) {
    return pngResponse(rendered, hasData ? CARD_CACHE_CONTROL : PLACEHOLDER_CACHE_CONTROL);
  }

  // No fonts on the retry. If a malformed or truncated font file is what broke
  // the render, handing satori the same bytes again fails the same way — and
  // the whole point of this fallback is to be the attempt that cannot.
  const wordmark = await renderPng(brandCard(false), undefined);
  if (wordmark) return pngResponse(wordmark, PLACEHOLDER_CACHE_CONTROL);

  // Nothing left to try: a card of one string in the bundled font failed, so
  // the renderer itself is broken. Answering 500 rather than throwing keeps the
  // stack trace out of the response and, more usefully, keeps `no-store` on it
  // so the CDN does not hold the failure once the deploy is fixed.
  console.error('[og] both the card and the wordmark fallback failed to render');
  return new Response(null, { status: 500, headers: { 'Cache-Control': 'no-store' } });
}

async function renderPng(
  card: ReactElement,
  fonts: LoadedFont[] | undefined,
): Promise<ArrayBuffer | null> {
  try {
    const response = new ImageResponse(card, {
      ...OG_SIZE,
      // Without this a 🚽 is a tofu box, which is most of the card gone.
      emoji: 'twemoji',
      // Read off disk rather than fetched: a card must not need the network to
      // set its own type. Omitted only when the files could not be read, which
      // `ImageResponse` answers by using the Noto Sans it bundles.
      ...(fonts ? { fonts } : {}),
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
  /**
   * Days with at least one flush, for the card's contribution graph — the same
   * array the profile page's own graph is built from.
   *
   * Null, not `[]`, when the RPC gave us nothing usable. The two are different
   * statements and the card draws them differently: an empty array is a real
   * account with a year of empty tiles, which is true of anyone who has not
   * flushed yet, while null means we do not know and the card omits the graph
   * rather than asserting a blank year.
   */
  days: DayCount[] | null;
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
      days: dayCountsFrom(data.days),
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
 * The RPC's `days` array, narrowed to the shape the graph builder expects.
 *
 * Rows that do not parse are dropped rather than defaulted: a day with an
 * unreadable count contributes nothing to a picture of when someone flushed,
 * and inventing a zero for it would draw an empty tile on a day we have no
 * claim about. `buildContributionGraph` ignores dates outside its window and
 * sums duplicates, so no ordering or de-duplication is owed here.
 */
function dayCountsFrom(value: unknown): DayCount[] | null {
  if (!Array.isArray(value)) return null;

  const days: DayCount[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const { date, count } = entry;
    // YYYY-MM-DD, which is the key shape the builder's counts map is built on;
    // anything else cannot line up with a cell and would be silently ignored.
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) continue;
    days.push({ date, count: Math.floor(count) });
  }
  return days;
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
