/**
 * The unfurl for one flush.
 *
 * It is a picture of the site rather than a card about it: the floating
 * navigation pill across the top, the feed's own section head with its live
 * chip, and one row underneath drawn the way the timeline draws one. A reader
 * who follows the link arrives somewhere they have already seen — which is more
 * than a card carrying the same words in an arrangement that exists nowhere in
 * the app can do.
 *
 * Everything is sized for the thumbnail, not for the 1200x630 canvas. Slack
 * renders an unfurl about 360px wide, Bluesky and Discord around 300px, which is
 * a 4x reduction — so no text is under 34px and the row's own furniture is the
 * hierarchy. Weight does the work it does everywhere else in the app now: the
 * cards carry a real 800 (see `CARD_FONTS` in og-data.ts) rather than leaning on
 * size alone because the bundled face had one weight.
 */

import type { ReactElement } from 'react';
import {
  genericOgCard,
  getFlushForOg,
  ogEmojiWell,
  ogNavIdentity,
  ogNavPill,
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
  // A promise since Next 16 — see the note on the profile card's copy of this.
  params: Promise<{ handle: string; rkey: string }>;
}): Promise<Response> {
  const { handle, rkey } = await params;
  const flush = await getFlushForOg(handle, rkey);
  return renderOgCard(flush ? flushCard(flush) : genericOgCard(), {
    hasData: flush !== null,
  });
}

function flushCard(flush: OgFlush): ReactElement {
  const text = truncateOgText(flush.text, MAX_TEXT_CODE_POINTS);
  const date = formatCardDate(flush.createdAt);

  return (
    <div style={OG_STYLES.page}>
      {/* The author rides in the bar; the row below is their flush alone. */}
      {ogNavPill(ogNavIdentity(flush.handle))}

      {/* The feed's own section head, live chip and all. It is what tells a
          reader that the row below is one of many and that the page it opens is
          still running — a single row on a ground, with nothing above it, could
          be anything. */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 16,
          margin: '30px 6px 18px',
        }}
      >
        <div
          style={{
            display: 'flex',
            fontSize: 38,
            fontWeight: 800,
            color: OG_PALETTE.ink,
          }}
        >
          Recent Flushes
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexShrink: 0,
            borderRadius: 999,
            padding: '8px 22px',
            backgroundColor: OG_PALETTE.chip,
            fontSize: 24,
            fontWeight: 800,
            color: OG_PALETTE.accent,
          }}
        >
          {/* Drawn, not typed. The live dot is `●` in the app's markup, and
              Nunito has no U+25CF — it rasterised as a replacement box. */}
          <div
            style={{
              display: 'flex',
              width: 16,
              height: 16,
              borderRadius: 999,
              backgroundColor: OG_PALETTE.sky,
            }}
          />
          Live
        </div>

        {/* Dropped rather than faked when the stored timestamp is implausible,
            which is why this row also reads correctly without it. `auto` on the
            left rather than `space-between` on the parent, so the heading and
            its live chip stay together when the date is missing. */}
        {date ? (
          <div
            style={{
              display: 'flex',
              flexShrink: 0,
              marginLeft: 'auto',
              fontSize: 32,
              color: OG_PALETTE.inkSoft,
            }}
          >
            {date}
          </div>
        ) : null}
      </div>

      {/* One row, drawn the way the feed draws one — well on the left, the
          flush beside it. The author and the date sit above it now rather than
          inside it, which is what lets the words run at 60 to 84px instead of
          sharing the row with two things that are not the flush. */}
      <div
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          backgroundColor: OG_PALETTE.panel,
          backgroundImage: OG_STYLES.card.backgroundImage,
          borderRadius: 44,
          padding: '32px 40px',
          boxShadow: `0 12px 0 ${OG_PALETTE.shadow}, inset 0 2px 0 ${OG_PALETTE.bevel}`,
          // The row is the last box that can absorb an overlong line, so
          // clipping stops here rather than spilling past the rounded corner.
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            width: '100%',
            alignItems: 'center',
            // A textless flush is the well and nothing else, so it is centred
            // rather than left hanging against a panel's worth of empty white.
            justifyContent: text ? 'flex-start' : 'center',
            gap: 30,
          }}
        >
          {/* 128px, a quarter of what this card used to set, and centred on the
            text rather than pinned to its top: with the handle up in the bar
            the words are the only thing it stands beside, so the two read as a
            pair. When there are no words the emoji IS the flush and takes the
            panel — the one case where a big well is the subject rather than an
            oversized bullet in front of one. */}
          {ogEmojiWell(flush.emoji, flush.uri, text ? 128 : 220)}

          {/* A flush with no text is legal — the lexicon requires the field, not
              characters in it. The text is the row's second child directly
              rather than the only thing inside a column: an empty column still
              takes its `flex: 1` and holds the well against the left edge, so
              the card meant to be a centred emoji was an emoji in the corner of
              an empty panel. */}
          {text ? (
            <div
              style={{
                flex: 1,
                minWidth: 0,
                // satori clamps and appends its own ellipsis, which is what
                // holds the row together when a record arrives from a PDS that
                // did not enforce the lexicon's 59-grapheme cap. It needs
                // `display: block`; flex has no line count to clamp.
                display: 'block',
                lineClamp: 3,
                // 240 characters with no space in them is one word, and a word
                // does not wrap: it ran off the right edge of the card and was
                // clipped mid-glyph with no ellipsis to show anything missing.
                wordBreak: 'break-word',
                fontSize: textFontSize(text),
                fontWeight: 800,
                lineHeight: 1.16,
                color: OG_PALETTE.ink,
              }}
            >
              {text}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * Type scale by length, so a three-word flush is not lost in the middle of the
 * row and a long one still lands inside three lines.
 *
 * Sized against the ~900px column beside the well — the whole row, now that the
 * handle is in the navigation bar and the date is in the section head. Nunito
 * 800 runs about 0.55em to the character, so the floor of 60px holds roughly 27
 * a line — 82 across three, comfortably past the 76 the truncator lets through,
 * which is what keeps satori's own ellipsis for records that arrived from a PDS
 * ignoring the lexicon rather than for ordinary flushes.
 *
 * Every step is larger than the old scale at the same length: the row is set in
 * a real 800 now, where the old card had one regular face and had to carry
 * hierarchy on size alone.
 */
function textFontSize(text: string): number {
  const length = Array.from(text).length;
  if (length <= 24) return 84;
  if (length <= 48) return 74;
  return 60;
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
