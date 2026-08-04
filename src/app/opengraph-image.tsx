/**
 * The unfurl for the site itself.
 *
 * Inherited by every route that does not draw its own — the home feed, About,
 * Stats, Donate, Login — which between them are most of the links anyone shares.
 * Until now they all unfurled `public/og-image.jpg`, a flat-white slab-serif
 * card that predates the redesign and carried a tagline the site had stopped
 * using.
 *
 * It is the masthead: the lockup, the tagline, the line under it, and the stance
 * chip beside the fundraiser's short ask — what the home page opens with, in the
 * order it opens with them, from the same constants. The trans flag is on the
 * card because it is on the page, and because the fundraiser is the reason the
 * page has a stance to state.
 *
 * No navigation bar, unlike the flush and profile cards. There it earns its
 * height: it is where the handle lives, and drawing the app around a row or a
 * stat panel is what makes those cards read as a place rather than as a graphic
 * about one. This card has no subject to introduce and nothing under the bar but
 * itself — simulated chrome around the site's own name is set dressing, and it
 * would push the tagline into a strip when the tagline is the whole point.
 *
 * No data, no lookups: this one is generated at build and served as a file.
 */

import type { ReactElement } from 'react';
import { ALL_GENDER_LINE, SHORT_ASK, TRANS_FLAG } from '@/lib/fundraiser';
import {
  ogChip,
  ogLockup,
  renderOgCard,
  OG_PALETTE,
  OG_SIZE,
  OG_STYLES,
} from '@/lib/og-data';

/** Node, not edge: the brand PNGs and the font binaries are read off disk. */
export const runtime = 'nodejs';

export const alt =
  'Flushes — The Internet’s Bathroom. Currently flushing? Tell the world. All-gender, always.';
export const size = OG_SIZE;
export const contentType = 'image/png';

/**
 * The masthead's own words, imported where they are constants and retyped here
 * where they are not: the tagline and the line under it live in the home page's
 * markup, which cannot be imported into an image. Named so the next person to
 * reword the masthead has somewhere obvious to look.
 *
 * The tagline is a list because the card sets its break by hand — see below.
 */
const TAGLINE = ['The Internet’s', 'Bathroom'];
const SUBLINE = 'Currently flushing? Tell the world.';

export default async function SiteOgImage(): Promise<Response> {
  return renderOgCard(siteCard(), { hasData: true });
}

function siteCard(): ReactElement {
  return (
    // The roomier margin the single-panel cards were drawn with. The 28px on
    // `OG_STYLES.page` is sized for the cards that carry a navigation bar, where
    // the wall is a margin around the app; with one panel on it the wall is a
    // mount around a card and wants the extra.
    <div style={{ ...OG_STYLES.page, padding: '36px 36px 48px' }}>
      <div
        style={{
          ...OG_STYLES.card,
          alignItems: 'center',
          justifyContent: 'center',
          padding: '36px 56px',
        }}
      >
        {/* The lockup leads, at the size a signature takes when it is the only
            thing standing for the site — there is no bar to carry it now. */}
        <div style={{ display: 'flex', flexShrink: 0, marginBottom: 30 }}>{ogLockup(62)}</div>

        {/* One element per line, and the break chosen here rather than found by
            the layout. satori gives a wrapping box the height of a single line
            — as a flex container, as a block, and as a block with a definite
            width — so the tagline painted its second line straight through the
            subline underneath. Every line below is one line by construction, so
            nothing has to be measured. The break is the one the masthead's
            `text-wrap: balance` picks on a phone. */}
        {/* `flexShrink: 0` on all three blocks below. A flex child shrinks by
            default, and satori shrinks the BOX without reflowing the text in
            it: over-constrain this column by a few pixels and the lines paint
            through each other, which looks like a broken renderer rather than
            like a card that ran out of room. Pinned, an overrun would clip at
            the panel's rounded edge instead — visible, and obviously a layout
            to fix. The sizes below leave it about 18px of slack. */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            flexShrink: 0,
          }}
        >
          {TAGLINE.map((line) => (
            <div
              key={line}
              style={{
                display: 'flex',
                fontSize: 92,
                fontWeight: 800,
                lineHeight: 1.06,
                letterSpacing: '-0.02em',
                color: OG_PALETTE.ink,
              }}
            >
              {line}
            </div>
          ))}
        </div>

        <div
          style={{
            display: 'flex',
            flexShrink: 0,
            marginTop: 18,
            fontSize: 44,
            fontWeight: 700,
            color: OG_PALETTE.ink2,
          }}
        >
          {SUBLINE}
        </div>

        {/* The stance and the ask, as the masthead pairs them: the flag rides
            the stance the way it does on the page, and the fundraiser is named
            beside it rather than drawn as a button nobody can press. */}
        <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0, gap: 16, marginTop: 26 }}>
          {ogChip(ALL_GENDER_LINE, 34, TRANS_FLAG)}
          {ogChip(SHORT_ASK, 34)}
        </div>
      </div>
    </div>
  );
}
