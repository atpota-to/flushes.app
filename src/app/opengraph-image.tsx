/**
 * The unfurl for the site itself.
 *
 * Inherited by every route that does not draw its own — the home feed, About,
 * Stats, Donate, Login — which between them are most of the links anyone shares.
 * Until now they all unfurled `public/og-image.jpg`, a flat-white slab-serif
 * card that predates the redesign and carried a tagline the site had stopped
 * using.
 *
 * It is the masthead, in the frame the other two cards use: the navigation pill
 * across the top, then the tagline, the line under it, and the stance chip —
 * the same three things the home page opens with, in the same order, from the
 * same constants. The trans flag is on the card because it is on the page, and
 * because the fundraiser is the reason the page has a stance to state.
 *
 * No data, no lookups: this one is generated at build and served as a file.
 */

import type { ReactElement } from 'react';
import { ALL_GENDER_LINE, SHORT_ASK, TRANS_FLAG } from '@/lib/fundraiser';
import {
  ogChip,
  ogNavDestinations,
  ogNavPill,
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
    <div style={OG_STYLES.page}>
      {/* Nobody to introduce here, so the bar's leading end carries what the
          app has in it instead. */}
      {ogNavPill(ogNavDestinations())}

      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          marginTop: 28,
          backgroundColor: OG_PALETTE.panel,
          backgroundImage: OG_STYLES.card.backgroundImage,
          borderRadius: 44,
          padding: '32px 56px',
          boxShadow: `0 12px 0 ${OG_PALETTE.shadow}, inset 0 2px 0 ${OG_PALETTE.bevel}`,
          overflow: 'hidden',
        }}
      >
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
                fontSize: 96,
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
            marginTop: 20,
            fontSize: 46,
            fontWeight: 700,
            color: OG_PALETTE.ink2,
          }}
        >
          {SUBLINE}
        </div>

        {/* The stance and the ask, as the masthead pairs them: the flag rides
            the stance the way it does on the page, and the fundraiser is named
            beside it rather than drawn as a button nobody can press. */}
        <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0, gap: 16, marginTop: 28 }}>
          {ogChip(ALL_GENDER_LINE, 34, TRANS_FLAG)}
          {ogChip(SHORT_ASK, 34)}
        </div>
      </div>
    </div>
  );
}
