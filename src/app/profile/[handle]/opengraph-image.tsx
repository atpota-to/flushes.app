/**
 * The unfurl for one flusher's profile.
 *
 * Same construction as the flush card — the navigation pill with the handle at
 * its right-hand end, then one of the app's own panels filling everything below
 * it — with the profile's two headline numbers in it and a year of their
 * flushing under them. The graph is the same picture the profile page
 * draws, built from the same `days` array by the same `buildContributionGraph`,
 * because a total is a number anyone could have and the shape of a year is the
 * thing that is actually theirs.
 *
 * Thumbnail-first sizing throughout: nothing is set below 30px, and the graph is
 * built to survive a 4x reduction as texture even where individual days cannot.
 */

import type { ReactElement } from 'react';
import { buildContributionGraph, type GraphWeek } from '@/lib/contribution-graph';
import {
  genericOgCard,
  getProfileForOg,
  ogChip,
  ogEmojiWell,
  ogNavIdentity,
  ogNavPill,
  ogRollMark,
  renderOgCard,
  OG_FIGURE_FAMILY,
  OG_PALETTE,
  OG_SIZE,
  OG_STYLES,
  type OgProfile,
} from '@/lib/og-data';

/**
 * Node, not edge: `getProfileForOg` calls a Supabase RPC with the service-role
 * key, resolves identities through `pds.ts` and its process-lifetime caches, and
 * the brand marks and font binaries are read off the filesystem.
 */
export const runtime = 'nodejs';

/**
 * Rendered per request; `renderOgCard` sets the CDN window. A profile card is
 * a live count, so the route's own cache must not be the thing deciding how
 * long "1,234 flushes" stays true.
 */
export const dynamic = 'force-dynamic';

export const alt =
  'A Flushes profile: the handle, their total flushes, their current streak, and a year of their flushing';
export const size = OG_SIZE;
export const contentType = 'image/png';

/** Pinned to en-US so the same profile does not unfurl as 1,234 and 1.234. */
const NUMBER_FORMAT = new Intl.NumberFormat('en-US');

/* -------------------------------------------------------------------------- */
/* The graph                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * A year, as the profile page shows one — 52 columns rather than the page's 53,
 * because a whole number of weeks divides the card's width evenly and the
 * difference is one column at the far left of a picture nobody counts.
 */
const GRAPH_WEEKS = 52;
const GRAPH_DAYS = GRAPH_WEEKS * 7;

/**
 * Cell geometry, chosen from the width it has to fill. 52 columns at a 20px
 * pitch is 1036px against the 1064px inside the panel, so the strip runs very
 * nearly the full width and a wider cell would not fit another column's worth;
 * 7 rows of the same pitch is 136px, which is what is left under the figure now
 * that the handle rides in the navigation bar rather than in a row of its own.
 */
const CELL = 16;
const CELL_GAP = 4;

/**
 * The five shades, resolved from the `color-mix()` ramp in
 * ContributionGraph.module.css — satori computes no colour functions, so the
 * mixes are done here and the results pasted, exactly as `OG_PALETTE` pastes
 * the tokens. **Change these with that file.**
 *
 *   0  --skeleton, an empty well
 *   1  --sky 65% over --panel
 *   2  --sky
 *   3  --sky 70% over --ink
 *   4  --sky 40% over --ink
 *
 * The light theme only, like everything else on a card: a PNG cannot answer
 * `prefers-color-scheme`. The endpoints match the ratios that file states for
 * light — #dceaf5 to #3575a9, a 4.03:1 span.
 */
const GRAPH_LEVELS = ['#dceaf5', '#94caf5', '#5badf0', '#4891cd', '#3575a9'];

/** The strip's pixel size, derived so the two agree by construction. */
const GRAPH_PITCH = CELL + CELL_GAP;
const GRAPH_WIDTH = GRAPH_WEEKS * GRAPH_PITCH - CELL_GAP;
const GRAPH_HEIGHT = 7 * GRAPH_PITCH - CELL_GAP;

/**
 * The year, as ONE image rather than 364 boxes.
 *
 * This is a performance fix, not a style choice, and the numbers are worth
 * writing down. Drawn as flex children — a div per day, each with a fill, a
 * radius and (on the empty ones) the inset lip the app's tiles carry — a
 * profile card took 12 seconds to rasterise, and a profile whose year was
 * mostly empty took **51**, because satori resolves box-shadow per node and an
 * empty year is 364 nodes that all have one. Every unfurl of a quiet profile
 * would have timed out in Slack, Discord and Bluesky alike, and the same card
 * costs 51 seconds of a serverless invocation each time a crawler asks.
 *
 * satori hands an SVG data URI to resvg as a nested image, which is the same
 * road the wall tile takes and is one rasterise pass for the whole strip. The
 * cost went back to roughly what a card without a graph costs.
 *
 * What is lost: the inset lip under an empty tile, which cannot be expressed as
 * an SVG rect without doubling the geometry. It is affordable — the lip exists
 * because level 0 sits at 1.23:1 against the app's panel and needs an edge to
 * be seen at all, and these tiles are 16px on a white card rather than 12px on
 * a page, where the fill alone carries.
 */
function graphImage(weeks: GraphWeek[]): ReactElement {
  const rects: string[] = [];

  weeks.forEach((week, column) => {
    week.cells.forEach((cell, row) => {
      // A padding slot is space, not a day: the window is padded out to whole
      // weeks at both ends and those cells are `null`, which is a different
      // statement from "no flushes" and is drawn as nothing at all.
      if (!cell) return;

      const x = column * GRAPH_PITCH;
      const y = row * GRAPH_PITCH;
      // --r-sm/3, the third-of-a-radius that keeps a 16px square from reading
      // as a circle.
      rects.push(
        `<rect x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="4" fill="${GRAPH_LEVELS[cell.level]}"/>`,
      );
      // The glaze a filled tile does with light. Level 0 is left flat: on an
      // empty tile the highlight pushes the top-left back toward the panel and
      // dissolves the square it is meant to draw.
      if (cell.level > 0) {
        rects.push(
          `<rect x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="4" fill="url(#glaze)"/>`,
        );
      }
    });
  });

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${GRAPH_WIDTH}" height="${GRAPH_HEIGHT}">` +
    '<defs><radialGradient id="glaze" cx="0.3" cy="0.16" r="0.9">' +
    '<stop offset="0" stop-color="#ffffff" stop-opacity="0.238"/>' +
    '<stop offset="0.62" stop-color="#ffffff" stop-opacity="0"/>' +
    '</radialGradient></defs>' +
    `${rects.join('')}</svg>`;

  return (
    // Base64 rather than percent-encoding: the payload is machine-generated and
    // never read by a human, and it cannot be broken by a quote or a hash the
    // way an inline-escaped one can.
    //
    // next/image is not available here in any sense: this tree is handed to
    // satori, which implements a subset of CSS and knows one element by that
    // name. There is no LCP to lose — the output is a PNG.
     
    <img
      src={`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`}
      width={GRAPH_WIDTH}
      height={GRAPH_HEIGHT}
      // Decorative inside a card that carries its own `alt` export, which is
      // the string a screen reader actually reaches for an unfurled image.
      alt=""
    />
  );
}

/**
 * The graph, or null when there is nothing honest to draw.
 *
 * Null `days` means the RPC gave us no usable array, which is not the same as a
 * year with nothing in it — so the card drops the graph and keeps its figure
 * rather than printing 364 empty tiles about somebody who may well flush daily.
 * An empty array is drawn: that is a real, true, empty year.
 */
function contributionStrip(profile: OgProfile): ReactElement | null {
  if (!profile.days) return null;

  const graph = buildContributionGraph(profile.days, new Date(), GRAPH_DAYS);
  if (graph.weeks.length === 0) return null;

  return (
    // Held to the strip's own width so the caption's two ends line up with the
    // first and last column rather than with the panel, which would leave the
    // right-hand label hanging past the picture it is labelling.
    <div
      style={{ display: 'flex', flexDirection: 'column', width: GRAPH_WIDTH, marginTop: 34 }}
    >
      {graphImage(graph.weeks.slice(-GRAPH_WEEKS))}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          marginTop: 12,
          fontSize: 26,
          color: OG_PALETTE.inkSoft,
        }}
      >
        <div style={{ display: 'flex' }}>The past year</div>
        {/* What the picture actually totals, so the two numbers on the card are
            never read as disagreeing: the hero is everything they have ever
            flushed and this is the window the tiles cover. */}
        <div style={{ display: 'flex' }}>
          {`${NUMBER_FORMAT.format(graph.totalInRange)} in the last 52 weeks`}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

export default async function ProfileOgImage({
  params,
}: {
  // A promise since Next 16: the image-generating functions take request-time
  // params the same way a page does. `generateImageMetadata` is the exception
  // and still receives them synchronously; this file has none.
  params: Promise<{ handle: string }>;
}): Promise<Response> {
  const { handle } = await params;
  const profile = await getProfileForOg(handle);
  return renderOgCard(profile ? profileCard(profile) : genericOgCard(), {
    hasData: profile !== null,
  });
}

function profileCard(profile: OgProfile): ReactElement {
  const total = NUMBER_FORMAT.format(profile.totalCount);
  const graph = contributionStrip(profile);

  return (
    <div style={OG_STYLES.page}>
      {/* The handle rides in the bar, so the panel below starts directly under
          it and takes the height a separate heading row used to. */}
      {ogNavPill(
        ogNavIdentity(profile.handle, ogEmojiWell(profile.topEmoji, profile.handle, 56)),
      )}

      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          marginTop: 28,
          backgroundColor: OG_PALETTE.panel,
          backgroundImage: OG_STYLES.card.backgroundImage,
          borderRadius: 44,
          padding: '34px 40px',
          boxShadow: `0 12px 0 ${OG_PALETTE.shadow}, inset 0 2px 0 ${OG_PALETTE.bevel}`,
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 32 }}>
          {/* The roll as the mascot beside the figure, at the figure's own
              scale and not inside a well — StreakBadge's rule, for its reason:
              every other emoji in the app is an identifier in a disc, and at
              this size a disc would read as a feed row glued to a stat panel. */}
          {ogRollMark(124)}

          <div style={{ display: 'flex', alignItems: 'center', flex: 1, minWidth: 0 }}>
            <div
              style={{
                fontFamily: OG_FIGURE_FAMILY,
                fontWeight: 800,
                fontSize: heroFontSize(total),
                lineHeight: 1,
                color: OG_PALETTE.ink,
              }}
            >
              {total}
            </div>
            {/* Centred on the figure rather than sat on its baseline, which
                was a constant tuned by eye — a fifth of the hero — that had to
                be retuned at every step of the type scale.
                
                Centring is honest for this pair, which is worth knowing rather
                than hoping: measured off the binaries, Baloo's digits ink from
                -0.018em to 0.625em about the baseline against an ascent of
                1.078 and a descent of 0.524, which puts their optical centre
                0.027em from the centre of the line box — 4px at the largest
                hero this card sets. The figure is as good as centred in its own
                box, so anything centred against that box lines up with it. */}
            <div
              style={{
                display: 'flex',
                flexShrink: 0,
                fontSize: 54,
                fontWeight: 800,
                color: OG_PALETTE.inkSoft,
                marginLeft: 20,
              }}
            >
              {profile.totalCount === 1 ? 'flush' : 'flushes'}
            </div>
          </div>

          {/* Streak state is carried by the words and not by the fill — a card
              is a flat image, so "amber means at risk" has nowhere to be
              explained and nothing to be compared against. */}
          {ogChip(
            profile.currentStreak > 0
              ? `${NUMBER_FORMAT.format(profile.currentStreak)}-day streak`
              : 'No active streak',
            36,
          )}
        </div>

        {graph}
      </div>
    </div>
  );
}

/**
 * Shrink the hero for the accounts that earned a longer one.
 *
 * A four-digit total is the common case and gets the full size; the steps below
 * it keep "1,234,567 flushes" on one line beside the roll and the streak chip,
 * which is a tighter row than the figure had when it sat beside a 300px well
 * with the whole card to itself. Even the smallest step is twice the 30px floor
 * the rest of the card holds to.
 */
function heroFontSize(formattedTotal: string): number {
  if (formattedTotal.length <= 5) return 140;
  if (formattedTotal.length <= 7) return 116;
  return 92;
}
