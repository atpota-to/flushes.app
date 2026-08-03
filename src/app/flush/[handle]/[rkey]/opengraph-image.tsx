/**
 * The unfurl for one flush.
 *
 * It is a feed row, blown up: the glazed emoji well on the left, the handle over
 * the flush text beside it, all on a white panel floating on a hard blue offset
 * over the tiled wall. That is deliberate — the card and the timeline are the
 * same object at two sizes, so a link that unfurls in Slack looks like the page
 * it opens.
 *
 * Everything is sized for the thumbnail, not for the 1200x630 canvas. Slack
 * renders an unfurl about 360px wide, Bluesky and Discord around 300px, which is
 * a 4x reduction — so the emoji is 220px, no text is under 48px, and hierarchy
 * is carried by size and colour rather than by weight, because the font
 * `ImageResponse` bundles has a regular face only and satori will not synthesise
 * a bold one. (Squish sets its headings at 600/700 in decoy; decoy is a Typekit
 * webfont and cannot be loaded into satori, which is exactly why the wordmark
 * ships as a PNG.)
 */

import type { ReactElement } from 'react';
import {
  genericOgCard,
  getFlushForOg,
  ogEmojiWell,
  ogIdentityLabel,
  ogWordmark,
  renderOgCard,
  truncateOgText,
  OG_PALETTE,
  OG_SIZE,
  OG_STYLES,
  type OgFlush,
} from '@/lib/og-data';

/**
 * Node, not edge: this route reads Supabase with the service-role key, goes
 * through `pds.ts`, whose TTL caches assume a process that outlives a request,
 * and reads the brand PNGs off the filesystem.
 */
export const runtime = 'nodejs';

/**
 * Rendered per request, with the CDN window set by `renderOgCard` instead.
 * Without this the route's own cache can pin whichever card was drawn first —
 * including a generic one drawn while the index was lagging behind a flush
 * posted seconds earlier, which is exactly when a permalink gets crawled.
 */
export const dynamic = 'force-dynamic';

export const alt = 'A flush posted on Flushes: its emoji, its text, and who flushed';
export const size = OG_SIZE;
export const contentType = 'image/png';

/** Three lines at the smallest type; the lexicon caps a flush at 59 graphemes. */
const MAX_TEXT_CODE_POINTS = 76;

export default async function FlushOgImage({
  params,
}: {
  params: { handle: string; rkey: string };
}): Promise<Response> {
  const flush = await getFlushForOg(params.handle, params.rkey);
  return renderOgCard(flush ? flushCard(flush) : genericOgCard(), { hasData: flush !== null });
}

function flushCard(flush: OgFlush): ReactElement {
  const text = truncateOgText(flush.text, MAX_TEXT_CODE_POINTS);
  const date = formatCardDate(flush.createdAt);

  return (
    <div style={OG_STYLES.page}>
      <div style={OG_STYLES.card}>
        {/* Takes the card's spare height and centres the pair in it, so a
            one-line flush sits level with the well rather than clinging to the
            top edge. */}
        <div style={{ display: 'flex', flex: 1, alignItems: 'center', gap: 40 }}>
          {ogEmojiWell(flush.emoji, flush.uri)}

          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', fontSize: 52, color: OG_PALETTE.accent }}>
              {ogIdentityLabel(flush.handle, 22)}
            </div>

            {/* A flush with no text is legal — the lexicon requires the field,
                not characters in it — and renders as the well and the handle
                alone rather than as an empty box with a stray line of leading. */}
            {text ? (
              <div
                style={{
                  // satori clamps to three lines and appends its own ellipsis,
                  // which is what holds the card together when a record arrives
                  // from a PDS that did not enforce the lexicon's 59-grapheme
                  // cap. It needs `display: block`; flex has no line count to
                  // clamp. Three rather than the old two because the text column
                  // is 700px now, not the card's full width — the well took the
                  // left third and the lines got shorter.
                  display: 'block',
                  lineClamp: 3,
                  // 240 characters with no space in them is one word, and a word
                  // does not wrap: it ran off the right edge of the card and was
                  // clipped mid-glyph with no ellipsis to show anything missing.
                  wordBreak: 'break-word',
                  fontSize: textFontSize(text),
                  lineHeight: 1.25,
                  color: OG_PALETTE.ink,
                  marginTop: 16,
                }}
              >
                {text}
              </div>
            ) : null}
          </div>
        </div>

        {/* Rule 2: no rule above the footer. The old card had a 2px hairline
            here and the redesign's border tokens resolve to transparent, so
            porting it would have drawn nothing at all — space separates the
            footer now, which is what the app does. */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexShrink: 0,
            marginTop: 24,
          }}
        >
          {/* The wordmark, not the words: "flushes.app" set in Noto Sans was
              the app introducing itself in a typeface it does not use. Null
              when the PNG is unreadable, and the row still lays out. */}
          {ogWordmark(60)}
          {/* Dropped rather than faked when the stored timestamp is
              implausible, which is why this is a two-child flex row that also
              reads correctly with one child. */}
          {date ? (
            <div
              style={{
                display: 'flex',
                flexShrink: 0,
                fontSize: 48,
                color: OG_PALETTE.inkSoft,
              }}
            >
              {date}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * Type scale by length, so a three-word flush is not lost in the middle of the
 * card and a long one still lands inside three lines. Sized against the 700px
 * column beside the well rather than the card's full width: at 48px that column
 * holds about 28 characters a line, which is 84 across three — comfortably past
 * the 76 the truncator lets through. The floor is 48px because below that the
 * text stops being readable in a Bluesky thumbnail, which is the only place most
 * people will ever see it.
 */
function textFontSize(text: string): number {
  const length = Array.from(text).length;
  if (length <= 24) return 64;
  if (length <= 48) return 56;
  return 48;
}

/**
 * The date, pinned to en-US and UTC.
 *
 * Pinned because the alternative is a card whose wording depends on the locale
 * and timezone of whichever machine happened to render it, so the same
 * permalink unfurls differently in two regions for no reason a reader could
 * work out.
 */
function formatCardDate(createdAt: string | null): string | null {
  if (!createdAt) return null;

  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return null;

  return new Intl.DateTimeFormat('en-US', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}
