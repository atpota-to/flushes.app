'use client';

import Link from 'next/link';
import styles from './DonationRow.module.css';
import { donationAmount, type Donation } from '@/lib/donations';
import { formatRelativeTime } from '@/lib/time-utils';

/**
 * A donation, as a row in the feed.
 *
 * The fundraiser bar in the masthead says how much has been raised. This says
 * that somebody just gave, in the place where the site's other events appear —
 * which is the whole argument for it: a total ticking from $40 to $65 is a
 * number changing, and a person deciding to give $25 is a thing that happened.
 *
 * Deliberately NOT a link to /donate. Every donation would otherwise be a fresh
 * ask, and the rule this app holds itself to is one ask per surface; the home
 * page's is the bar above the feed. A row that reports a donation and asks for
 * nothing is the version that can sit in the feed ten times without the feed
 * turning into a fundraising drive.
 *
 * It also has no drawer, no reactions and no replies. A donation is not a
 * record in anybody's repo — there is no at:// URI to react to, and inventing
 * an engagement surface for it would mean writing reactions against a subject
 * that does not exist on the network.
 *
 * ==========================================================================
 * Who it names
 * ==========================================================================
 *
 * "Someone", unless the donor wrote their own handle in the donation comment.
 * This app never reads a donor's name from the fundraiser's platform — see the
 * note at the top of lib/donations for what the boundary is and where it sits —
 * so the only way a name appears here is that the person published it
 * themselves, in a comment box, on the charity's own public page.
 *
 * Which makes the handle a claim rather than a verification, and the row says
 * so: the visible text reads as an attribution, and the accessible name spells
 * out that the donor typed it and that Flushes has not checked who gave. The
 * route has at least resolved it, so it is a real account and not a typo, but
 * nothing establishes that it is *their* account.
 */

interface DonationRowProps {
  donation: Donation;
}

/**
 * There is no `isNew` here and no arrival halo, unlike a flush row.
 *
 * A flush can arrive while you are reading, because Jetstream pushes it. A
 * donation cannot: it is read once per page load from a route that is cached
 * for five minutes, so every donation on screen was already there when the page
 * opened and none of them ever "arrives". A prop for highlighting an arrival
 * that cannot happen would be the same kind of thing as the firehose worker
 * that was deleted from this repo — code that looks like it does something.
 */
export default function DonationRow({ donation }: DonationRowProps) {
  const amount = donationAmount(donation);
  const relative = formatRelativeTime(donation.createdAt);
  const { handle, comment } = donation;

  return (
    <article
      className={styles.row}
      // The accessible name for the whole row, carrying the caveat the visible
      // text cannot fit. Without it a screen reader reads "@dame.is donated
      // $25" as flatly as it reads a flush, which is the one reading of this
      // row that claims more than the app knows.
      aria-label={
        handle
          ? `${amount} donated ${relative}. The donor gave the handle @${handle} in their donation comment; Flushes has not verified who donated.`
          : `${amount} donated ${relative}, anonymously.`
      }
    >
      <div className={styles.head}>
        <div className={styles.main}>
          {/* The glyph is decoration and the well is a fill, exactly as in the
              feed's own rows — it never carries text, so it is hidden and the
              row's label above says what this is. */}
          <span className={styles.well} aria-hidden="true">
            💜
          </span>

          {/* The row's own aria-label restates this sentence with the caveat
              attached, so the prose is hidden to keep the amount from being
              read twice — but the link is not, and used to be.

              aria-hidden on the <p> took the link with it. A focusable element
              inside an aria-hidden subtree keeps its tab stop while being
              absent from the accessibility tree, so keyboard focus landed on
              something that announced as nothing: the axe `aria-hidden-focus`
              rule, and a WCAG 4.1.2 failure. Hiding it harder is not the fix
              either, because this is the only route from the row to the
              donor's profile — so the hiding moved down onto the two spans
              that genuinely duplicate the label, and the link kept its name. */}
          <p className={styles.lead}>
            {handle ? (
              <Link
                href={`/profile/${encodeURIComponent(handle)}`}
                className={styles.donor}
                // The caveat where a mouse can find it. The row's accessible
                // name carries the same sentence for everybody else.
                title="This handle was written in the donation comment. Flushes has not verified who donated."
              >
                @{handle}
              </Link>
            ) : (
              <span className={styles.donorAnon} aria-hidden="true">
                Someone
              </span>
            )}{' '}
            <span aria-hidden="true">
              donated <span className={styles.amount}>{amount}</span>
            </span>
          </p>

          {/* The donor's own words, through the same read-side filter as every
              flush. Curly quotes rather than a border or an italic: it is a
              quotation, and the one thing the row must not do is let a
              stranger's sentence read as the site's own copy. */}
          {comment && (
            <p className={styles.comment}>
              <span aria-hidden="true">&ldquo;</span>
              {comment}
              <span aria-hidden="true">&rdquo;</span>
            </p>
          )}
        </div>

        <div className={styles.meta}>
          {/* No link on the timestamp. A flush's timestamp opens the flush;
              this has nowhere to go, because the donation is held by the
              charity and not by this site. */}
          <time className={styles.timestamp} dateTime={donation.createdAt}>
            {relative}
          </time>
        </div>
      </div>
    </article>
  );
}
