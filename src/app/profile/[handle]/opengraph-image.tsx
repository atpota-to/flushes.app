/**
 * The unfurl for one flusher's profile.
 *
 * Same thumbnail-first sizing as the flush card: the total is the hero because
 * it is the one number that survives being shrunk to 300px wide, the emoji is
 * 200px, and nothing is set below 48px.
 */

import type { ReactElement } from 'react';
import {
  genericOgCard,
  getProfileForOg,
  ogIdentityLabel,
  renderOgCard,
  OG_PALETTE,
  OG_SIZE,
  OG_STYLES,
  type OgProfile,
} from '@/lib/og-data';

/**
 * Node, not edge: `getProfileForOg` calls a Supabase RPC with the service-role
 * key and resolves identities through `pds.ts` and its process-lifetime caches.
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
        <div style={{ flex: 1, display: 'flex', alignItems: 'center' }}>
          <div style={{ fontSize: 200, lineHeight: 1, marginRight: 32 }}>{profile.topEmoji}</div>

          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div style={{ fontSize: 52, color: OG_PALETTE.accent }}>
              {ogIdentityLabel(profile.handle, 22)}
            </div>

            {/* The hero. `flex-end` rather than a baseline: satori aligns boxes,
                so the label is pushed down to sit on the number's baseline
                instead of floating level with its cap height. */}
            <div style={{ display: 'flex', alignItems: 'flex-end', marginTop: 12 }}>
              <div style={{ fontSize: heroFontSize(total), lineHeight: 1, color: OG_PALETTE.text }}>
                {total}
              </div>
              <div
                style={{
                  fontSize: 56,
                  color: OG_PALETTE.secondaryText,
                  marginLeft: 16,
                  marginBottom: 6,
                }}
              >
                {profile.totalCount === 1 ? 'flush' : 'flushes'}
              </div>
            </div>

            {/* Streak state is carried by the words, not by a colour or a glyph:
                a card is a flat image, so "amber means at risk" has nowhere to
                be explained and nothing to be compared against. */}
            <div style={{ fontSize: 52, color: OG_PALETTE.text, marginTop: 16 }}>
              {profile.currentStreak > 0
                ? `🧻 ${NUMBER_FORMAT.format(profile.currentStreak)}-day streak`
                : 'No active streak'}
            </div>
          </div>
        </div>

        {/* Never shrinks: a wrapped 253-character handle would otherwise take
            its extra line out of the footer and cut the wordmark in half. */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            borderTop: `2px solid ${OG_PALETTE.border}`,
            paddingTop: 20,
            flexShrink: 0,
          }}
        >
          <div style={{ fontSize: 48, color: OG_PALETTE.accent }}>flushes.app</div>
        </div>
      </div>
    </div>
  );
}

/**
 * Shrink the hero for the accounts that earned a longer one. A four-digit
 * total is the common case and gets the full size; the steps below it keep
 * "1,234,567 flushes" on one line rather than wrapping the label under the
 * number, and even the smallest step is more than twice the 48px floor.
 */
function heroFontSize(formattedTotal: string): number {
  if (formattedTotal.length <= 5) return 148;
  if (formattedTotal.length <= 7) return 124;
  return 100;
}
