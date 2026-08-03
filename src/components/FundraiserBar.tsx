import Link from 'next/link';
import styles from './FundraiserBar.module.css';
import {
  GOAL_USD,
  ORG_NAME,
  RAISED_USD,
  SHORT_ASK,
  TOTAL_AS_OF,
  formatAsOf,
  formatUsd,
  progressPercent,
} from '@/lib/fundraiser';

interface FundraiserBarProps {
  /**
   * Where the bar sends the reader, or omitted to render it as a plain
   * readout. /donate passes nothing — a page does not ask you to visit itself,
   * and that page already carries the one ask it is allowed.
   */
  href?: string;
  /**
   * The action's wording. It changes with the surface — the masthead is the
   * first thing a reader meets and says what it is, /stats is a page of
   * numbers and says what to do about one — but the statement above it never
   * does; that is what lib/fundraiser owns.
   */
  cta?: string;
  /**
   * Whether the bar draws its own surface.
   *
   * 'panel' is the default and is what the home masthead and /donate want: a
   * white capsule sitting on the ground, or on /donate's tinted appeal card.
   * 'flat' drops the fill, the shadow and the padding for a caller that has
   * already put it inside a --panel card — which /stats does, and where the
   * default would be a white card on a white card, visible only by its own
   * shadow.
   */
  surface?: 'panel' | 'flat';
}

/**
 * The campaign's progress, as one bar.
 *
 * On the home page this stands where the global flush counter used to: same
 * slot under the tagline, same job of being the one number in the masthead.
 * The counter was a fact about the site; this is the reason the site is asking
 * for anything, which is worth more of that space.
 *
 * Deliberately not a client component. It has no state, no effects and no
 * event handlers — every value it prints is a build-time constant out of
 * lib/fundraiser — so it renders on the server for the pages that are server
 * components and simply travels into the bundle for the home page, which is
 * not.
 *
 * The empty state is the interesting one. `RAISED_USD` is null until somebody
 * has a total to type in, and this renders that as no track at all rather than
 * as a bar sitting at zero: an empty bar is a claim that nobody has given
 * anything, which is a statement about the campaign that we are in no position
 * to make. The goal and the ask still show, so the bar is useful from the day
 * it ships.
 */
export default function FundraiserBar({
  href,
  cta = 'Donate',
  surface = 'panel',
}: FundraiserBarProps) {
  const percent = progressPercent();
  const goal = formatUsd(GOAL_USD);
  const raised = RAISED_USD === null ? null : formatUsd(RAISED_USD);
  const asOf = formatAsOf(TOTAL_AS_OF);

  return (
    <div className={surface === 'flat' ? `${styles.bar} ${styles.flat}` : styles.bar}>
      <p className={styles.lead}>
        <span className={styles.leadText}>{SHORT_ASK}</span>
        {/* The pair of numbers, kept on one line and to the right of the
            label, so the eye finds "of $5,000" without reading the sentence
            again. Before there is a total it is just the goal — "of" needs
            something to be a share of. */}
        <span className={styles.amounts}>
          {raised === null ? (
            <span className={styles.goalOnly}>{goal} goal</span>
          ) : (
            <>
              <span className={styles.raised}>{raised}</span>
              <span className={styles.goal}> of {goal}</span>
            </>
          )}
        </span>
      </p>

      {/* No track without a number behind it — see the note above. */}
      {percent !== null && raised !== null && (
        <div
          className={styles.track}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          /* The percentage is what the bar draws; the money is what the
             sentence means. Both are announced, in that order, because
             "62 percent" on its own is a share of something the reader has not
             been told. */
          aria-valuetext={`${percent}% — ${raised} of ${goal} raised for ${ORG_NAME}`}
        >
          {/* Inline width because it is data, not styling: it is the one
              number in this component that cannot be written in a stylesheet. */}
          <span className={styles.fill} style={{ width: `${percent}%` }} />
        </div>
      )}

      {/* Rendered only when it holds something. An always-on wrapper would
          leave its own gap under the track on the surface that passes no href
          and has no date yet, which is every surface on day one. */}
      {(href || asOf) && (
        <p className={styles.foot}>
          {href ? (
            <Link href={href} className={styles.cta}>
              {cta}
            </Link>
          ) : null}
          {/* A total with no date on it reads as live, and this one is typed
              in by hand. Absent until there is a total to date. */}
          {asOf ? <span className={styles.asOf}>Updated {asOf}</span> : null}
        </p>
      )}
    </div>
  );
}
