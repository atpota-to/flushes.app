/**
 * The unfurl for one flusher's profile.
 *
 * Same construction as the flush card — glazed emoji well, white panel on a hard
 * blue offset, tiled wall behind it — with the total in place of the flush text,
 * because it is the one number that survives being shrunk to 300px wide. The
 * streak is a chip, the way a status is a chip everywhere in the app.
 *
 * Thumbnail-first sizing throughout: the emoji is 220px and nothing is set below
 * 48px.
 */

import type { ReactElement } from 'react';
import {
  genericOgCard,
  getProfileForOg,
  ogEmojiWell,
  ogIdentityLabel,
  ogRollMark,
  ogWordmark,
  renderOgCard,
  OG_PALETTE,
  OG_SIZE,
  OG_STYLES,
  type OgProfile,
} from '@/lib/og-data';

/**
 * Node, not edge: `getProfileForOg` calls a Supabase RPC with the service-role
 * key, resolves identities through `pds.ts` and its process-lifetime caches, and
 * the brand marks are read off the filesystem.
 */
export const runtime = 'nodejs';

/**
 * Rendered per request; `renderOgCard` sets the CDN window. A profile card is
 * a live count, so the route's own cache must not be the thing deciding how
 * long "1,234 flushes" stays true.
 */
export const dynamic = 'force-dynamic';

export const alt = 'A Flushes profile: the handle, their total flushes, and their current streak';
export const size = OG_SIZE;
export const contentType = 'image/png';

/** Pinned to en-US so the same profile does not unfurl as 1,234 and 1.234. */
const NUMBER_FORMAT = new Intl.NumberFormat('en-US');

export default async function ProfileOgImage({
  params,
}: {
  params: { handle: string };
}): Promise<Response> {
  const profile = await getProfileForOg(params.handle);
  return renderOgCard(profile ? profileCard(profile) : genericOgCard(), {
    hasData: profile !== null,
  });
}

function profileCard(profile: OgProfile): ReactElement {
  const total = NUMBER_FORMAT.format(profile.totalCount);

  return (
    <div style={OG_STYLES.page}>
      <div style={OG_STYLES.card}>
        <div style={{ display: 'flex', flex: 1, alignItems: 'center', gap: 40 }}>
          {/* Keyed on the handle, not on a flush URI — there is no flush here,
              and the handle is what makes this person's card the same colour
              every time it is drawn. */}
          {ogEmojiWell(profile.topEmoji, profile.handle)}

          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', fontSize: 52, color: OG_PALETTE.accent }}>
              {ogIdentityLabel(profile.handle, 22)}
            </div>

            {/* The hero. `flex-end` rather than a baseline: satori aligns boxes,
                so the label is pushed down to sit on the number's baseline
                instead of floating level with its cap height. */}
            <div style={{ display: 'flex', alignItems: 'flex-end', marginTop: 12 }}>
              <div style={{ fontSize: heroFontSize(total), lineHeight: 1, color: OG_PALETTE.ink }}>
                {total}
              </div>
              <div
                style={{
                  display: 'flex',
                  flexShrink: 0,
                  fontSize: 56,
                  color: OG_PALETTE.inkSoft,
                  marginLeft: 16,
                  marginBottom: 6,
                }}
              >
                {profile.totalCount === 1 ? 'flush' : 'flushes'}
              </div>
            </div>

            {/* A chip, like the live indicator on the feed: a --sky-soft pill
                with --ink on it at 7.26:1. Streak state is carried by the words
                and not by the fill — a card is a flat image, so "amber means at
                risk" has nowhere to be explained and nothing to be compared
                against, and the chip is the same colour either way. */}
            <div
              style={{
                display: 'flex',
                alignSelf: 'flex-start',
                alignItems: 'center',
                marginTop: 24,
                padding: '14px 32px',
                borderRadius: 999,
                backgroundColor: OG_PALETTE.chip,
                fontSize: 48,
                color: OG_PALETTE.ink,
              }}
            >
              {profile.currentStreak > 0
                ? `🧻 ${NUMBER_FORMAT.format(profile.currentStreak)}-day streak`
                : 'No active streak'}
            </div>
          </div>
        </div>

        {/* The whole lockup, in the order the navigation bar sets it: wordmark
            then roll. Kept together rather than pushed to opposite ends —
            split across a 1040px footer the roll stops reading as half a logo
            and starts reading as a stray thumbnail in the corner. The flush
            card puts a date at the other end instead; this one leaves it empty.

            Never shrinks: a wrapped 253-character handle would otherwise take
            its extra line out of the footer and cut the wordmark in half. */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 20,
            flexShrink: 0,
            marginTop: 24,
          }}
        >
          {ogWordmark(60)}
          {ogRollMark(78)}
        </div>
      </div>
    </div>
  );
}

/**
 * Shrink the hero for the accounts that earned a longer one. A four-digit total
 * is the common case and gets the full size; the steps below it keep
 * "1,234,567 flushes" on one line rather than wrapping the label under the
 * number, which the 700px column beside the well makes tighter than it was when
 * the number had the card's full width. Even the smallest step is nearly twice
 * the 48px floor.
 */
function heroFontSize(formattedTotal: string): number {
  if (formattedTotal.length <= 5) return 140;
  if (formattedTotal.length <= 7) return 112;
  return 88;
}
