/**
 * The unfurl for the site itself.
 *
 * Inherited by every route that does not draw its own — the home feed, About,
 * Stats, Donate, Login — which between them are most of the links anyone shares.
 * They used to unfurl `public/og-image.jpg`, a flat-white slab-serif card that
 * predated the redesign and carried a tagline the site had stopped using. That
 * file is gone now, along with four other pieces of unreferenced art; this is
 * the only reason its name is still written down anywhere.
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
 * The tagline is a list of lines because the card breaks it by hand rather
 * than letting the layout wrap it — see below for why.
 */
const TAGLINE = ['The Internet’s Bathroom'];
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
        {/* The lockup IS the card. At 156px of wordmark it runs 975px of the
            1016 inside the panel, which is as large as it goes before the roll
            has to come off the end — and at unfurl size, where a card is 300px
            wide, a mark this size is the only thing that survives whole. */}
        <div style={{ display: 'flex', flexShrink: 0 }}>{ogLockup(156, 20)}</div>

        {/* Everything below is detail under it. The tagline drops from the 92px
            it ran at when it was the hero to 48 and sits back in --ink-2; the
            line under it is a caption in --ink-3; the chips are the smallest
            thing on the card. A reader at thumbnail size gets the mark and the
            shape of a sentence, which is what a card that size can carry.

            One element per line, and any break chosen here rather than found by
            the layout: satori gives a wrapping box the height of a SINGLE line
            — as a flex container, as a block, and as a block with a definite
            width alike — so a tagline that wrapped painted its second line
            straight through the caption underneath. At 48px this one is a
            single line with room to spare; a longer one gets broken by hand
            into another entry rather than left to wrap.

            `flexShrink: 0` throughout, because a flex child shrinks by default
            and satori shrinks the BOX without reflowing the text inside it.
            Over-constrain this column by a few pixels and the lines paint
            through each other, which reads as a broken renderer rather than as
            a card that ran out of room; pinned, an overrun clips at the panel's
            rounded edge instead, which is visible and obviously a layout to
            fix. The sizes here leave about 90px of slack. */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            flexShrink: 0,
            marginTop: 30,
          }}
        >
          {TAGLINE.map((line) => (
            <div
              key={line}
              style={{
                display: 'flex',
                fontSize: 48,
                fontWeight: 800,
                lineHeight: 1.1,
                letterSpacing: '-0.01em',
                color: OG_PALETTE.ink2,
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
            marginTop: 10,
            fontSize: 32,
            fontWeight: 700,
            color: OG_PALETTE.inkSoft,
          }}
        >
          {SUBLINE}
        </div>

        {/* The stance and the ask, as the masthead pairs them: the flag rides
            the stance the way it does on the page, and the fundraiser is named
            beside it rather than drawn as a button nobody can press. */}
        <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0, gap: 14, marginTop: 24 }}>
          {ogChip(ALL_GENDER_LINE, 28, TRANS_FLAG)}
          {ogChip(SHORT_ASK, 28)}
        </div>
      </div>
    </div>
  );
}
