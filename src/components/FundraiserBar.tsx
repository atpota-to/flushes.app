'use client';

import Link from 'next/link';
import styles from './FundraiserBar.module.css';
import DonorThanks from './DonorThanks';
import { Skeleton } from './Skeleton';
import { DONOR_STRIP_LIMIT, DONOR_THANKS_LEAD } from '@/lib/donors';
import {
  ASK_CTA,
  GOAL_USD,
  ORG_NAME,
  RAISED_SUFFIX,
  SHORT_ASK,
  SHOW_PROGRESS,
  TRANS_FLAG,
  checkpointNote,
  formatAsOf,
  formatUsd,
  goalCheckpoints,
  goalsNote,
  metGoals,
  progressPercent,
} from '@/lib/fundraiser';
import { useFundraiserTotal } from '@/lib/useFundraiserTotal';

interface FundraiserBarProps {
  /**
   * Where the bar sends the reader, or omitted to render it as a plain
   * readout. /donate passes nothing — a page does not ask you to visit itself,
   * and that page already carries the one ask it is allowed.
   */
  href?: string;
  /**
   * The action's wording, for a surface that needs something other than the
   * standing ask. Nothing passes it today — ASK_CTA names the charity, which is
   * the thing the button has to do — and it stays because the copy is a
   * lib/fundraiser string either way: an override chooses between written
   * lines, it does not invent one.
   */
  cta?: string;
  /**
   * The line above the track, when SHORT_ASK is not the right one. Same
   * arrangement as `cta` above, and likewise unused since the label and the
   * button stopped saying the same name.
   */
  lead?: string;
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
  /**
   * How wide the bar is allowed to be.
   *
   * 'measure' is the default: 34rem, because the masthead centres its children
   * and a bar that shrink-wrapped to its own text would be a different width on
   * every page.
   *
   * 'full' takes whatever the container gives it, which is what /donate's
   * appeal card wants. There the card is the measure — it is already holding
   * one for the paragraph above — and a 34rem bar inside a wider card left a
   * column of empty tint down one side of it.
   */
  width?: 'measure' | 'full';
  /**
   * Where the donor row's "+N more" goes, and — by being set at all — whether
   * the bar carries a donor row at all.
   *
   * One prop rather than a boolean and a href, because the two would never
   * differ: a row without somewhere to send the rest of the list is a row that
   * hides people, and a href with no row is nothing. The home masthead passes
   * `/donate#donors`, /donate passes `#donors`, and /stats passes neither
   * because a page of numbers is not where a thank-you goes.
   *
   * The row lives inside the card rather than under it. It is part of the
   * fundraiser — the same object as the total and the ask — and a row of names
   * sitting on the page ground below the card read as an unrelated thing that
   * had drifted there.
   */
  donorsHref?: string;
}

/**
 * The campaign's progress, as one bar.
 *
 * On the home page this stands where the global flush counter used to: same
 * slot under the tagline, same job of being the one number in the masthead.
 * The counter was a fact about the site; this is the reason the site is asking
 * for anything, which is worth more of that space.
 *
 * It reads the published record through `useFundraiserTotal`, which fetches
 * once per page load however many bars are on screen. That makes this a client
 * component even on the two pages that are otherwise static — worth it,
 * because the alternative is a number that can only change with a deploy, and
 * a total that goes stale is the failure mode this whole arrangement exists to
 * avoid.
 *
 * Three states, and the difference between the last two is the point:
 *
 *   loading  a placeholder the exact height of the track, so nothing under the
 *            bar moves when the answer lands
 *   known    the amounts and a track, filled to whatever share has been
 *            raised — including none of it
 *   unknown  the goal alone, and NO track. Both sources being down is not a
 *            statement about the campaign, and a bar at 0% would be one
 */
export default function FundraiserBar({
  href,
  cta = ASK_CTA,
  lead = SHORT_ASK,
  surface = 'panel',
  width = 'measure',
  donorsHref,
}: FundraiserBarProps) {
  const { loading, total } = useFundraiserTotal();

  const percent = progressPercent(total);
  /**
   * Whether the figures are known — which is the only question that decides
   * whether a track is drawn.
   *
   * A zero is a figure. This briefly withheld the track until something had
   * been raised, on the reasoning that an empty bar reads as "nobody has given
   * to this"; the call now is that a fundraiser without a bar does not read as
   * a fundraiser at all, and a bar starting at nothing and filling is the whole
   * point of the thing. So $0 of $5,000 draws an empty track and says so.
   *
   * The one case that still draws nothing is not knowing: both sources down,
   * `total === null`. That is not a claim about the campaign, and a track at 0%
   * would be.
   */
  const hasTotal = total !== null;
  // The record carries its own goal so it can be moved without a deploy; the
  // constant is what to say before the record has been read.
  const goal = formatUsd(total?.goalUsd ?? GOAL_USD);
  const raised = total === null ? null : formatUsd(total.raisedUsd);
  // Only a hand-published figure carries a date, and only a hand-published
  // figure needs one: a live read is current to within the route's cache, and
  // stamping today's date on it every day would be noise dressed as rigour.
  // `updatedAt` is absent for `source: 'live'`, so this falls out on its own.
  const asOf = formatAsOf(total?.updatedAt ?? null);
  /**
   * The goals this campaign has already had, as marks on the track it is
   * running now.
   *
   * Empty for a campaign whose goal has never moved, which is the state this
   * renders in until the day the goal is raised — so nothing below changes the
   * bar as it stands today. See `goalCheckpoints` for what earns a mark.
   */
  const checkpoints = goalCheckpoints(total);
  /**
   * The milestone line, from whichever definition of "milestone" this mode
   * has.
   *
   * With a track, a milestone is a mark on it that the fill has gone past, and
   * the goal being aimed at is the far end rather than a mark — so the current
   * goal is excluded. Without one, there is nothing being aimed at and the
   * current goal is just the most recent goal to have been met, so it counts
   * like the rest. See `metGoals`.
   */
  const note = SHOW_PROGRESS ? checkpointNote(checkpoints) : goalsNote(metGoals(total));

  // Composed rather than branched: the surface and the measure are two
  // separate decisions, and .flat happens to drop the measure as well because a
  // card that has already set one is the only caller that wants it.
  const barClass = [
    styles.bar,
    surface === 'flat' ? styles.flat : '',
    width === 'full' ? styles.full : '',
    // A met goal is not news for long, and the card was sized for a campaign
    // that still had something to prove. Without the track it is three short
    // things — what this is, how much, and the way to add to it — and the
    // padding, the figure and the donor chips all come down a step to match.
    SHOW_PROGRESS ? '' : styles.totalMode,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={barClass}>
      <p className={styles.lead}>
        <span className={styles.leadText}>{lead}</span>
        {/* The pair of numbers, kept on one line and to the right of the
            label, so the eye finds "of $5,000" without reading the sentence
            again. Before there is a total it is just the goal — "of" needs
            something to be a share of. Only in the progress layout: without a
            goal the figure is not a share of anything and moves out of this
            line to become the thing the card is about. */}
        <span className={styles.amounts}>
          {loading ? (
            // Sized in em against the amounts' own font-size, so it occupies
            // roughly the box the figures will and the line does not reflow
            // when they land. Narrower without a goal after it.
            <Skeleton width={SHOW_PROGRESS ? '9em' : '5em'} height="1.4em" />
          ) : !hasTotal ? (
            // Neither source answered.
            //
            // With a goal there is still something true to print — the target,
            // which is a fact about the campaign rather than about the money.
            // Without one there is nothing: the only figure this card has is
            // the total, and it does not have it. So the line is the label
            // alone, and the card is a label and an ask, which is still a
            // whole thing to show. A $0 here would be a claim.
            SHOW_PROGRESS ? <span className={styles.goalOnly}>{goal} goal</span> : null
          ) : (
            <>
              <span className={styles.raised}>{raised}</span>
              {SHOW_PROGRESS ? (
                <span className={styles.goal}> of {goal}</span>
              ) : (
                <span className={styles.goal}> {RAISED_SUFFIX}</span>
              )}
            </>
          )}
        </span>
      </p>

      {/* The track's slot. A placeholder of the same height while the figures
          are being read, the real thing once they are in — including at zero —
          and nothing at all only when neither source answered. */}
      {!SHOW_PROGRESS ? null : loading ? (
        <Skeleton width="100%" height="14px" />
      ) : (
        percent !== null &&
        raised !== null &&
        hasTotal && (
          <div
            className={styles.track}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            /* The percentage is what the bar draws; the money is what the
               sentence means. Both are announced, in that order, because
               "62 percent" on its own is a share of something the reader has
               not been told. */
            aria-valuetext={`${percent}%, ${raised} of ${goal} raised for ${ORG_NAME}`}
          >
            {/* Inline width because it is data, not styling: it is the one
                number in this component that cannot be written in a
                stylesheet. */}
            <span className={styles.fill} style={{ width: `${percent}%` }} />

            {/* The old goals, notched into the well where they fall on the
                current one. aria-hidden as a set: each mark is a picture of
                the sentence under the track, not a second fact, and a screen
                reader announcing "$1,000" twice from one bar would be reading
                the illustration out loud.

                Keyed by the amount, which is unique — `toPastGoals` dedupes —
                and stable when the goal moves again, so React keeps the
                existing marks in place and animates only the fill past them. */}
            {checkpoints.map((checkpoint) => (
              <span
                key={checkpoint.amountUsd}
                aria-hidden="true"
                className={[
                  styles.checkpoint,
                  checkpoint.passed ? styles.checkpointPassed : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                /* Inline for the same reason the fill's width is: a position
                   along the track is data. Two decimals because the raw share
                   is a repeating fraction often enough — $1,000 of $3,000 is
                   33.333333333333336 — and that is a silly thing to put in the
                   DOM to place a two-pixel mark. */
                style={{ left: `${checkpoint.percent.toFixed(2)}%` }}
              />
            ))}
          </div>
        )
      )}

      {/* What the marks mean, and the only form of them a screen reader gets.
          Absent entirely until a goal has actually been passed — see
          `checkpointNote`, which prints nothing for a mark the money has not
          reached yet, and nothing at all while the figures are still loading,
          because a total of null has no history to have passed. No skeleton
          under the track for the same reason: this line is usually absent, so
          reserving its height on every bar would leave a gap on the campaigns
          that never move their goal. */}
      {note && <p className={styles.note}>{note}</p>}

      {/* Rendered only when it holds something. An always-on wrapper would
          leave its own gap under the track on the surface that passes no href
          and has no date yet. */}
      {(href || asOf) && (
        <p className={styles.foot}>
          {href ? (
            <Link href={href} className={styles.cta}>
              <span>
                {cta}{'\u00A0'}<span aria-hidden="true">{TRANS_FLAG}</span>
              </span>
            </Link>
          ) : null}
          {/* A total with no date on it reads as live, and this one is
              transcribed by hand every few days. */}
          {asOf ? <span className={styles.asOf}>Updated {asOf}</span> : null}
        </p>
      )}

      {/* The people who gave, at the foot of the card that asks for it.
          Centred, because everything above it is; quiet, because it is a
          footnote to the ask rather than a second one. It renders nothing at
          all until somebody has been marked, so a campaign with no verified
          donors leaves the card exactly as it was. */}
      {donorsHref && (
        <div className={styles.donors}>
          <DonorThanks
            limit={DONOR_STRIP_LIMIT}
            label={DONOR_THANKS_LEAD}
            moreHref={donorsHref}
            align="center"
            /* Smaller alongside the smaller card. With a track above them the
               chips were the right weight for the surface; under a two-line
               readout they were the largest thing in it. */
            size={SHOW_PROGRESS ? 'full' : 'compact'}
          />
        </div>
      )}
    </div>
  );
}
