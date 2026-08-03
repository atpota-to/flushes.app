/**
 * The unfurl for one flush.
 *
 * Everything here is sized for the thumbnail, not for the 1200x630 canvas.
 * Slack renders an unfurl about 360px wide, Bluesky and Discord around 300px,
 * which is a 4x reduction — so the emoji is 200px, no text is under 48px, and
 * hierarchy is carried by size and colour rather than by weight, because the
 * font `ImageResponse` bundles has a regular face only and satori will not
 * synthesise a bold one.
 */

import type { ReactElement } from 'react';
import {
  genericOgCard,
  getFlushForOg,
  ogIdentityLabel,
  renderOgCard,
  truncateOgText,
  OG_PALETTE,
  OG_SIZE,
  OG_STYLES,
  type OgFlush,
} from '@/lib/og-data';

/**
 * Node, not edge: this route reads Supabase with the service-role key and goes
 * through `pds.ts`, whose TTL caches assume a process that outlives a request.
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

/** Two lines at the smallest type; the lexicon caps a flush at 59 graphemes. */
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
        {/* Nothing shrinks. Flex would otherwise take the overflow out of
            whichever box could give — which was the text, squeezed to a height
            that cut its second line in half through the middle of the glyphs. */}
        <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
          <div style={{ fontSize: 200, lineHeight: 1, marginRight: 32 }}>{flush.emoji}</div>
          <div style={{ display: 'flex', fontSize: 56, color: OG_PALETTE.accent }}>
            {ogIdentityLabel(flush.handle, 22)}
          </div>
        </div>

        {/* A flush with no text is legal — the lexicon requires the field, not
            characters in it — and renders as emoji and handle alone rather than
            as an empty box with a stray line of leading. */}
        {text ? (
          <div
            style={{
              // satori clamps to two lines and appends its own ellipsis, which
              // is what holds the card together when a record arrives from a
              // PDS that did not enforce the lexicon's 59-grapheme cap. It
              // needs `display: block`; flex has no line count to clamp.
              display: 'block',
              lineClamp: 2,
              // 240 characters with no space in them is one word, and a word
              // does not wrap: it ran off the right edge of the card and was
              // clipped mid-glyph with no ellipsis to show anything was missing.
              wordBreak: 'break-word',
              fontSize: textFontSize(text),
              lineHeight: 1.25,
              color: OG_PALETTE.text,
              margin: '16px 0',
              flexShrink: 0,
            }}
          >
            {text}
          </div>
        ) : null}

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTop: `2px solid ${OG_PALETTE.border}`,
            paddingTop: 20,
            flexShrink: 0,
          }}
        >
          <div style={{ fontSize: 48, color: OG_PALETTE.accent }}>flushes.app</div>
          {/* Dropped rather than faked when the stored timestamp is
              implausible, which is why the footer is a two-child flex row that
              also reads correctly with one child. */}
          {date ? (
            <div style={{ fontSize: 48, color: OG_PALETTE.secondaryText }}>{date}</div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * Type scale by length, so a three-word flush is not lost in the middle of the
 * card and a long one still lands inside two lines. The floor is 48px because
 * below that the text stops being readable in a Bluesky thumbnail, which is the
 * only place most people will ever see it.
 */
function textFontSize(text: string): number {
  const length = Array.from(text).length;
  if (length <= 28) return 72;
  if (length <= 56) return 60;
  return 52;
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
