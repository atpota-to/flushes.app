'use client';

import { useId } from 'react';
import Link from 'next/link';
import styles from './DonorThanks.module.css';
import { Skeleton } from './Skeleton';
import { donorHref, donorMoreLabel, donorName, type Donor } from '@/lib/donors';
import { useDonors } from '@/lib/useDonors';

/**
 * The people who gave, by name, as a row of chips.
 *
 * Four surfaces render this and there is one component, because it is one list
 * of one set of people and the only thing that differs is how many of them fit:
 * the home masthead and /donate's appeal show the first few under the donate
 * control, and /donate and /about carry the whole thing. A capped list with a
 * "+2 more" on the end is not a different component from an uncapped one.
 *
 * ==========================================================================
 * What it will and will not say
 * ==========================================================================
 *
 * This is not a donor list and cannot be one: Flushes never learns who donated
 * — see the header of lib/donations — so everybody here is somebody the site's
 * own account has a record for, and plenty of people have given without any of
 * it reaching a record. The copy under the full list says so. Two further
 * consequences are visible in the markup:
 *
 *   - No amounts, ever. The records do not carry one, this app does not know
 *     one, and a wall of names ordered by size is a different and much worse
 *     object than a wall of names.
 *   - Nothing here asks for money. Every surface that carries this already
 *     spends its one ask on the control above it, and a thank-you that turns
 *     into a second ask is not a thank-you. The "+N more" goes to the rest of
 *     the list, never to the fundraiser.
 *
 * It renders nothing at all when there is nobody to name, rather than an empty
 * state inviting the reader to be the first — see the note on the empty branch.
 *
 * Which people a capped row shows, and what order anybody appears in, changes
 * with every page load. The shuffle is `useDonors`' — one order per load, shared
 * by every surface on the page — and it exists because of the cap: with six
 * marked and four shown, any fixed order leaves the same two people off the
 * home page forever.
 */

interface DonorThanksProps {
  /**
   * Show at most this many, with a link to the rest. Omitted shows everybody,
   * which is what the two full lists want.
   */
  limit?: number;
  /**
   * Where the "+N more" chip goes. Only meaningful alongside `limit`; without
   * it the tail is a plain count, because a link to nothing is worse than a
   * number.
   */
  moreHref?: string;
  /**
   * A short line under the chips — a caption, not a heading.
   *
   * Under them rather than over them because the people are the thing and the
   * words are what they are for; a label on top made the row look like a
   * section of the card with its own title, which is what a heading does. The
   * two full lists pass nothing here and take their heading from the page.
   */
  label?: string;
  /**
   * Which way the row is set.
   *
   * 'center' is for the row inside the fundraiser bar, where everything else in
   * the card — the label, the track, the button — is centred or full width, and
   * a left-set row of chips under a centred button read as something that had
   * been dropped next to the card rather than put in it.
   *
   * 'start' is the default and is what a section of prose wants: the chips
   * begin on the same left edge as the paragraph above them.
   */
  align?: 'start' | 'center';
  /**
   * How much room the chips take.
   *
   * 'full' is the default and is what the two standing lists want: a 44px tap
   * target, a 28px avatar, and the name at --text-sm. Those pages are about
   * the donors, so the chips are the content.
   *
   * 'compact' is for the strip inside the fundraiser bar, where the chips are
   * a footnote under an ask rather than the point of the surface. It drops to
   * a 34px chip and a 22px avatar — above the 24px minimum target size in
   * WCAG 2.5.8, below the 44px AAA figure the full lists keep — because the
   * same names are one tap away at full size on /donate, which is where the
   * "+N more" chip already goes.
   */
  size?: 'full' | 'compact';
}

/** Placeholder chips, so the row's height is spent before the names land. */
function LoadingRow({ count, compact = false }: { count: number; compact?: boolean }) {
  return (
    <ul className={styles.chips} role="list" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <li key={index} className={styles.chip}>
          {/* Sized to the chip, not to a name: the widths differ per person and
              a placeholder pretending to know them would shuffle as they
              arrive. What this reserves is the row's height. */}
          <Skeleton
            width={compact ? '5.5rem' : '7rem'}
            height={compact ? '1.6rem' : '2rem'}
            radius="var(--r-pill)"
          />
        </li>
      ))}
    </ul>
  );
}

function DonorChip({ donor }: { donor: Donor }) {
  const name = donorName(donor);
  const href = donorHref(donor);

  const inner = (
    <>
      {donor.avatar ? (
        // A plain <img> rather than next/image, the same call ProfileSearch
        // makes and for the same two reasons: these are 28px and already on a
        // CDN, so the optimizer would proxy them for no gain, and an avatar
        // served from a host that is not in next.config.js remotePatterns
        // throws at render time where an <img> merely fails to paint. alt=""
        // because the name is right beside it.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={donor.avatar}
          alt=""
          className={styles.avatar}
          width={28}
          height={28}
          loading="lazy"
          decoding="async"
        />
      ) : (
        <span className={styles.avatarFallback} aria-hidden="true" />
      )}
      <span className={styles.name}>{name}</span>
    </>
  );

  return (
    <li className={styles.chip}>
      {href ? (
        // The handle as a tooltip, because the visible name is the display name
        // where there is one and the handle is how you would find them again.
        <Link href={href} className={styles.link} title={`@${donor.handle}`}>
          {inner}
        </Link>
      ) : (
        // No handle the AppView would verify and none on the record either, so
        // there is nowhere to send anybody. The chip still names them.
        <span className={styles.link} data-static="true">
          {inner}
        </span>
      )}
    </li>
  );
}

export default function DonorThanks({
  limit,
  moreHref,
  label,
  align = 'start',
  size = 'full',
}: DonorThanksProps) {
  const { loading, list } = useDonors();
  const labelId = useId();

  const shown = typeof limit === 'number' ? list.slice(0, limit) : list;
  const remaining = list.length - shown.length;

  if (loading) {
    return (
      <div className={styles.thanks} data-align={align} data-size={size}>
        <LoadingRow count={typeof limit === 'number' ? Math.min(limit, 3) : 3} compact={size === 'compact'} />
        {label && <p className={styles.label}>{label}</p>}
      </div>
    );
  }

  // Nobody to name, or the route could not answer. Both render as nothing at
  // all: an empty state here would either be a fundraising prompt on a surface
  // that has already made its one ask, or a line explaining an outage nobody
  // asked about. A thank-you with nobody in it is not a thing to draw.
  if (shown.length === 0) return null;

  return (
    <div className={styles.thanks} data-align={align} data-size={size}>
      {/* role="list" because `list-style: none` strips list semantics in
          Safari, and this is exactly the thing a screen reader should announce
          as a list of six.

          `aria-labelledby` points at the caption below it, so the list is named
          by the words that belong to it whichever way round they are drawn — a
          reader arriving at the list is told what it is before the names rather
          than after them. */}
      <ul
        className={styles.chips}
        role="list"
        aria-labelledby={label ? labelId : undefined}
      >
        {shown.map((donor) => (
          <DonorChip key={donor.did} donor={donor} />
        ))}

        {remaining > 0 && (
          <li className={styles.chip}>
            {moreHref ? (
              <Link href={moreHref} className={`${styles.link} ${styles.more}`}>
                {donorMoreLabel(remaining)}
              </Link>
            ) : (
              <span className={`${styles.link} ${styles.more}`} data-static="true">
                {donorMoreLabel(remaining)}
              </span>
            )}
          </li>
        )}
      </ul>

      {/* The caption. No emoji: the 💜 belonged to the sticker and the badge,
          where it is the whole of the mark, and in a line of four words next to
          six faces it was one more small round thing competing with them. */}
      {label && (
        <p className={styles.label} id={labelId}>
          {label}
        </p>
      )}
    </div>
  );
}
