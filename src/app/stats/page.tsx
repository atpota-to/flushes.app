'use client';

import { useState, useEffect, useId } from 'react';
import { useSoapTap } from '@/lib/useSoapTap';
import Link from 'next/link';
import styles from './stats.module.css';
import { fetchJson, isAbortError, errorMessage } from '@/lib/fetch-json';
import { toneFor } from '@/lib/emoji-tone';
import { linkableHandle, shortenDid } from '@/lib/flush-text';
import EmojiTrends from '@/components/EmojiTrends';
import FundraiserBar from '@/components/FundraiserBar';
import { ORG_NAME, formatUsd } from '@/lib/fundraiser';
import { useFundraiserTotal } from '@/lib/useFundraiserTotal';
import type { EmojiTrend, LeaderboardEntry } from '@/lib/types/stats';

/** Board rows shown before the runners-up disclosure opens. */
const BOARD_PREVIEW = 10;

/**
 * Emoji cards shown before the breakdown truncates.
 *
 * Eleven rather than a round twelve because the "•••" card takes a cell of the
 * grid like any other, so twelve is what lands on screen. That is three tidy
 * rows of four on a phone and a little over two in the desktop column, against
 * a palette of more than fifty glyphs — enough to see the shape of what people
 * pick without the tail of ones and twos that the full list ends in.
 */
const EMOJI_PREVIEW = 11;

interface StatsData {
  totalCount: number;
  flushesPerDay: number;
  chartData: { date: string; count: number }[];
  leaderboard: LeaderboardEntry[];
  /**
   * The board over the last 30 days. Optional at the type level because the RPC
   * that produces it deploys separately from this page — see the route's own
   * note — and absent means the window toggle is not offered at all, rather
   * than offered and empty.
   */
  leaderboard30d?: LeaderboardEntry[];
  totalFlushers: number;
  monthlyActiveFlushers: number;
  dailyActiveFlushers: number;
  /** First-ever flush in the last 30 days. Optional for the same reason. */
  newFlushers?: number;
  emojiStats: { emoji: string; count: number }[];
  /**
   * The last 30 days against the 30 before, biggest movers first, already
   * filtered to the emoji allowlist by the route.
   *
   * Imported from `@/lib/types/stats` rather than written out inline: the
   * route's own `Stats` type uses the same `EmojiTrend`, so the two ends of
   * this fetch cannot drift into disagreeing about the shape.
   */
  emojiTrends: EmojiTrend[];
}

export default function StatsPage() {
  // The tiles look pressable and are not; a tap gets soap. See lib/useSoapTap.
  const soap = useSoapTap();
  const [statsData, setStatsData] = useState<StatsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const trendsHeadingId = useId();
  // The published fundraiser figures. A separate source from the stats above —
  // that is our own index, this is a record in the site account's repo — and a
  // separate request, shared with the bar further down the page.
  const { total: fundraiser } = useFundraiserTotal();

  useEffect(() => {
    // Abort on unmount so a slow stats response can't land on a dead component.
    const controller = new AbortController();
    fetchStatsData(controller.signal);
    return () => controller.abort();
     
  }, []);

  // Function to fetch stats data
  const fetchStatsData = async (signal?: AbortSignal) => {
    try {
      setLoading(true);
      setError(null);
      
      // No cachebuster and no no-store. The stats endpoint recomputes its
      // aggregates from raw rows, so the `_t=` param and the no-cache headers
      // that used to be here forced that work to happen on every single page
      // view, for every visitor. The data changes slowly; the route caches for
      // five minutes and says so in its Cache-Control.
      // The leaderboard arrives with handles already attached.
      //
      // This used to run a Promise.all fetching plc.directory once per row
      // *inside the loading window that gates the whole page render*, so every
      // visitor blocked on ten cross-origin round trips and put their IP in
      // front of plc.directory — to recover a handle that was already sitting
      // in the flushing_records row the count came from. It also read
      // alsoKnownAs[0] unverified, the same trust bug fixed elsewhere.
      const data = await fetchJson<StatsData>('/api/bluesky/stats', { signal });
      setStatsData(data);
    } catch (err) {
      // A superseded or unmounted request is not a failure to report.
      if (isAbortError(err)) return;
      console.error('Error fetching stats:', err);
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={styles.container}>
      {/* The page's only <h1>. This was an <h2>, level with every section
          heading below it, so /stats had no top-level heading at all and its
          outline started one step down with five headings and nothing over
          them (open audit item). The sections stay <h2>; they now nest under
          this rather than sit beside it. */}
      <div className={styles.statsHeader}>
        <h1>Plumbing stats</h1>
        <p className={styles.statsSubtitle}>
          Global statistics for the Flushes network
        </p>
      </div>

      <div className={styles.controls}>
        <button 
          onClick={() => fetchStatsData()} 
          className={styles.refreshButton}
          disabled={loading}
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
        <Link href="/" className={styles.homeLink}>
          Back to the feed
        </Link>
      </div>

      {error && (
        <div className={styles.error}>{error}</div>
      )}

      {loading ? (
        <div className={styles.loadingContainer}>
          <div className={styles.loader}></div>
          <p>Loading stats...</p>
        </div>
      ) : statsData ? (
        <div className={styles.statsContent}>
          {/* Overall Stats */}
          {/* toLocaleString because the redesign sets these at --text-4xl:
              an unseparated "184227" is genuinely hard to read that large. */}
          <section className={styles.overallStats}>
            <h2>Overall flush activity</h2>
            <div className={styles.statsGrid}>
              <div className={styles.statCard} onPointerDown={soap}>
                <div className={styles.statValue}>{statsData.totalCount.toLocaleString()}</div>
                <div className={styles.statLabel}>Total flushes</div>
              </div>
              <div className={styles.statCard} onPointerDown={soap}>
                <div className={styles.statValue}>{statsData.flushesPerDay.toLocaleString()}</div>
                <div className={styles.statLabel}>Flushes per day</div>
              </div>
              <div className={styles.statCard} onPointerDown={soap}>
                <div className={styles.statValue}>{statsData.totalFlushers.toLocaleString()}</div>
                <div className={styles.statLabel}>Total flushers</div>
              </div>
              <div className={styles.statCard} onPointerDown={soap}>
                <div className={styles.statValue}>{statsData.monthlyActiveFlushers.toLocaleString()}</div>
                <div className={styles.statLabel}>Monthly active flushers</div>
              </div>
              <div className={styles.statCard} onPointerDown={soap}>
                <div className={styles.statValue}>{statsData.dailyActiveFlushers.toLocaleString()}</div>
                <div className={styles.statLabel}>Daily active flushers (avg)</div>
              </div>
              {/* The sixth tile, and the one that fills the grid out: five tiles
                  left a hole in the 3-up row from 768px and an odd one out in
                  the 2-up phone stack.

                  Rendered only when the number is really there. A missing key
                  arrives as `undefined`, and `undefined.toLocaleString()` is a
                  crash that would take the whole page down, while defaulting it
                  to 0 would state — in the same size type as every true figure
                  beside it — that nobody new has flushed all month. */}
              {typeof statsData.newFlushers === 'number' && (
                <div className={styles.statCard} onPointerDown={soap}>
                  <div className={styles.statValue}>{statsData.newFlushers.toLocaleString()}</div>
                  <div className={styles.statLabel}>New flushers (30 days)</div>
                </div>
              )}
            </div>
          </section>

          {/* The fundraiser.

              The flush total used to be printed in here beside the money, as a
              deliberate juxtaposition. It has gone back to the stats grid above
              where it belongs: this section is about one number, and standing a
              count of flushes next to a sum of dollars invited exactly the
              reading the copy was written to avoid — that flushing generates
              donations. It does not.

              What is left is the money and the way to add to it. */}
          <section className={styles.fundraiserSection}>
            <h2>The fundraiser</h2>
            <div className={styles.fundraiserTie}>
              {/* Reads the total through the same shared store the bar below
                  does, so the two cannot disagree and the page still makes one
                  request for the figure. While it is loading, and if neither
                  source answered, this says what is true without a number in it
                  rather than showing a placeholder — it is a sentence, and half
                  a sentence is not a loading state. */}
              <p className={styles.fundraiserRaised}>
                {fundraiser === null ? (
                  <>Flushers are raising money for {ORG_NAME}.</>
                ) : (
                  <>
                    Flushers have put{' '}
                    <span className={styles.fundraiserAmount}>
                      {formatUsd(fundraiser.raisedUsd)}
                    </span>{' '}
                    toward {ORG_NAME}.
                  </>
                )}
              </p>
            </div>
            {/* Flat: this is already inside a --panel card, and the bar's own
                capsule would be a white surface on a white surface. */}
            <FundraiserBar href="/donate" surface="flat" />
          </section>

          {/* Activity Chart */}
          <section className={styles.chartSection}>
            <h2>Monthly activity</h2>
            {statsData.chartData.length > 0 ? (
              (() => {
                // Hoisted out of the map, which recomputed it once per bar.
                const maxCount = Math.max(...statsData.chartData.map((d) => d.count));
                const busiest = statsData.chartData.reduce((a, b) =>
                  b.count > a.count ? b : a,
                );

                return (
                  <>
                    {/* One image, the way the profile's chart and the
                        contribution graph already are. These were bare divs
                        whose only description was a `title`, which is not
                        surfaced on touch and not reachable by keyboard — so on
                        a phone the chart was a row of unlabelled rectangles.
                        role="img" also prunes the bars from the accessibility
                        tree, which is what makes one label the whole content
                        rather than one label plus eighteen anonymous boxes. */}
                    <div
                      className={styles.chartContainer}
                      role="img"
                      aria-label={
                        `Flushes per month, ${monthLabel(statsData.chartData[0].date)} to ` +
                        `${monthLabel(statsData.chartData[statsData.chartData.length - 1].date)}. ` +
                        `Busiest month: ${busiest.count.toLocaleString('en-US')} ` +
                        `${busiest.count === 1 ? 'flush' : 'flushes'} in ` +
                        `${monthLabel(busiest.date)}.`
                      }
                    >
                      {statsData.chartData.map((dataPoint, index) => (
                        <div
                          key={index}
                          className={styles.chartBar}
                          style={{
                            height:
                              dataPoint.count === 0
                                ? '0'
                                : `${Math.min(100, (dataPoint.count / maxCount) * 100)}%`,
                          }}
                          title={`${monthLabel(dataPoint.date)}: ${dataPoint.count.toLocaleString('en-US')} ${dataPoint.count === 1 ? 'flush' : 'flushes'}`}
                        />
                      ))}
                    </div>

                    <div className={styles.chartLegend}>
                      <span className={styles.chartLegendItem}>
                        {monthLabel(statsData.chartData[0].date)}
                      </span>
                      <span className={styles.chartLegendItem}>
                        {monthLabel(statsData.chartData[statsData.chartData.length - 1].date)}
                      </span>
                    </div>
                  </>
                );
              })()
            ) : (
              <p className={styles.noDataMessage}>Nothing to chart yet.</p>
            )}
          </section>

          {/* Leaderboard */}
          <section className={styles.leaderboardSection}>
            <TopFlushers
              allTime={statsData.leaderboard}
              windowed={
                Array.isArray(statsData.leaderboard30d) ? statsData.leaderboard30d : null
              }
            />
          </section>

          {/* Emoji Statistics */}
          <section className={styles.emojiSection}>
            <h2>Emoji usage</h2>
            <EmojiUsage stats={statsData.emojiStats} />
          </section>

          {/* Emoji trends.
              Directly beneath the breakdown above, and deliberately so: that
              panel says which emoji get used, this one says which are moving,
              and both draw their coloured wells from the same hash of the
              glyph (lib/emoji-tone.ts) so a face is recognisable across the
              two without anyone having to re-read the label.

              No `loading` prop. This whole branch only renders once
              `statsData` exists — a refresh swaps the entire page for the
              loader — so passing `loading` would hand the component a value
              that is false every time it is read. */}
          <section className={styles.trendsSection} aria-labelledby={trendsHeadingId}>
            <h2 id={trendsHeadingId} className={styles.trendsHeading}>
              <span className={styles.trendsHeadingText}>Emoji trends</span>
              {/* Inside the heading, not under it. The comparison is not a
                  detail about the section, it is what the section measures,
                  and a percentage read without knowing the window is a number
                  about nothing. */}
              <span className={styles.trendsWindow}>last 30 days vs the 30 before</span>
            </h2>
            <p className={styles.trendsNote}>
              Ordered by the biggest change in uses, up or down, so a rare emoji that jumped
              outranks a common one that held steady. &ldquo;new&rdquo; means nobody used it at
              all in the earlier window.
            </p>
            <div className={styles.trendsBody}>
              <EmojiTrends trends={statsData.emojiTrends} />
            </div>
          </section>

          <div className={styles.shareSection}>
            <button 
              className={styles.shareButton}
              onClick={() => {
                // Generate share text. The URL stays pinned to production even
                // when this page is being served from testing.flushes.app —
                // this composes a public Bluesky post, and a public post should
                // never carry a staging link.
                const statsText = `${statsData.totalCount} flushes by ${statsData.totalFlushers} people on @flushes.app. ${statsData.monthlyActiveFlushers} of them flushed in the last month, ${statsData.dailyActiveFlushers} on an average day. https://flushes.app/stats`;
                window.open(`https://bsky.app/intent/compose?text=${encodeURIComponent(statsText)}`, '_blank');
              }}
            >
              Share These Stats
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.emptyState}>
          <p>Nothing to count yet.</p>
        </div>
      )}
    </div>
  );
}

/** Which window the board is counted over. */
type BoardRange = 'all' | '30d';

/**
 * The board, in two dimensions the page used to fix for you: how far down it
 * goes, and how far back it counts.
 *
 * Both stay collapsed by default. Ten rows and all time is the same board this
 * section has always shown — the runners-up and the 30-day window are answers
 * to "who else" and "who lately", and neither question is worth the space it
 * would cost to answer unasked, least of all in the narrow right-hand column
 * this section occupies from 1080px.
 *
 * Its own component rather than more JSX in the page for one reason: it holds
 * state now. Hoisting that to `StatsPage` would re-render the chart, the
 * fundraiser and both emoji panels every time somebody flips the window.
 */
/**
 * `2026-08` as `Aug 2026`.
 *
 * Pinned to en-US like every other formatter in the app. This was
 * `toLocaleDateString(undefined, …)` inline in the legend, twice — the host
 * locale, so the server rendered one month name and the browser hydrating in
 * another region rendered a different one, which React reports as a mismatch.
 * Built from the parts rather than parsed: `new Date('2026-08')` is UTC
 * midnight, which is the previous month anywhere west of Greenwich.
 */
function monthLabel(key: string): string {
  const [year, month] = key.split('-');
  const date = new Date(Number(year), Number(month) - 1);
  if (Number.isNaN(date.getTime())) return key;
  return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function TopFlushers({
  allTime,
  windowed,
}: {
  allTime: LeaderboardEntry[];
  /** Null when the payload has no windowed board; the toggle is then absent. */
  windowed: LeaderboardEntry[] | null;
}) {
  const listId = useId();
  const [range, setRange] = useState<BoardRange>('all');
  const [expanded, setExpanded] = useState(false);

  // One `await res.json()` away from being whatever a failed request left
  // behind, and `.slice` on a non-array throws and takes the page with it.
  const rows = (range === '30d' && windowed ? windowed : Array.isArray(allTime) ? allTime : []);
  const visible = expanded ? rows : rows.slice(0, BOARD_PREVIEW);
  const runnersUp = Math.max(0, rows.length - BOARD_PREVIEW);

  return (
    <>
      <div className={styles.boardHead}>
        <h2>Top flushers</h2>
        {windowed && (
          <div className={styles.segmented} role="radiogroup" aria-label="Leaderboard window">
            {(
              [
                ['all', 'All time'],
                ['30d', '30 days'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={range === value}
                className={`${styles.segment} ${range === value ? styles.segmentOn : ''}`}
                onClick={() => setRange(value)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Always rendered when the toggle is, and never only for the 30-day
          side: a line that appears and disappears would shift the board under
          the thumb that just tapped the control. It also says what the column
          of numbers counts, which "Flushes" alone stops doing the moment there
          are two possible answers. */}
      {windowed && (
        <p className={styles.leaderboardNote}>
          {range === '30d' ? 'Flushes in the last 30 days.' : 'Flushes since the beginning.'}
        </p>
      )}

      {rows.length > 0 ? (
        <>
          {/* A real table, because the trailing number in each row means
              nothing without its column. It was three header spans over
              sibling divs, so a reader arriving at "1,234" was told "1,234".

              Every `display` here is overridden — the rows are grid pills with
              their own radius and shadow, which table layout cannot draw — and
              overriding `display` on a table element drops its implicit role in
              every engine. So the roles are written out. Checked in the
              accessibility tree, not inferred: the markup alone would have
              produced a generic-container tree, which is what it was already
              doing. */}
          <table role="table" className={styles.leaderboard} id={listId}>
            <thead role="rowgroup">
              <tr role="row" className={styles.leaderboardHeader}>
                <th role="columnheader" scope="col" className={styles.rank}>
                  Rank
                </th>
                <th role="columnheader" scope="col" className={styles.user}>
                  User
                </th>
                <th role="columnheader" scope="col" className={styles.count}>
                  Flushes
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup" className={styles.leaderboardBody}>
            {visible.map((item, index) => {
              // Determine rank style class based on position. `index` is the
              // absolute rank because `visible` is a prefix of `rows`, so the
              // podium stays on the top three however far the list is opened.
              let rankClass = '';
              if (index === 0) rankClass = styles.topRank;
              else if (index === 1) rankClass = styles.secondRank;
              else if (index === 2) rankClass = styles.thirdRank;

              // Through the same guard the feed and the reply thread use: this
              // board interpolates the handle straight into `/profile/<it>`.
              const handle = linkableHandle(item.handle);

              return (
                // Keyed by DID, so a row belongs to a person rather than to a
                // position. The window is in the key as well because the two
                // boards share most of their names: without it React would
                // reuse the node of anybody who appears in both and remount
                // everybody else, so flipping the window would replay the
                // arrival animation on a scattered half of the rows. With it
                // the whole board re-deals at once, which is what changing what
                // is being counted should look like.
                <tr
                  key={`${range}-${item.did}`}
                  role="row"
                  className={`${styles.leaderboardItem} ${rankClass}`}
                >
                  {/* The rank heads the row, so the count is announced as
                      "Flushes, #3, 1,234" rather than as a bare number. */}
                  <th role="rowheader" scope="row" className={styles.rank}>
                    #{index + 1}
                  </th>
                  <td role="cell" className={styles.user}>
                    {handle ? (
                      <Link href={`/profile/${handle}`} title={`@${handle}`}>
                        @{handle}
                      </Link>
                    ) : (
                      // Was `item.did.substring(0, 10) + '...'`, which is the
                      // encoding the feed route used to build and the same
                      // reason it was removed: it reads as a truncated handle.
                      // `shortenDid` marks the cut with an ellipsis character
                      // and never produces something that looks linkable.
                      <span className={styles.unknownUser}>{shortenDid(item.did)}</span>
                    )}
                  </td>
                  <td role="cell" className={styles.count}>
                    {item.count.toLocaleString('en-US')}
                  </td>
                </tr>
              );
            })}
            </tbody>
          </table>

          {runnersUp > 0 && (
            <button
              type="button"
              className={styles.moreButton}
              aria-expanded={expanded}
              aria-controls={listId}
              onClick={() => setExpanded((open) => !open)}
            >
              {expanded
                ? `Show top ${BOARD_PREVIEW} only`
                : `Show ${runnersUp} runner${runnersUp === 1 ? '-up' : 's-up'}`}
            </button>
          )}
        </>
      ) : (
        <p className={styles.noDataMessage}>
          {range === '30d'
            ? 'Nobody has flushed in the last 30 days.'
            : 'Nobody has flushed yet.'}
        </p>
      )}
    </>
  );
}

/**
 * The emoji breakdown, truncated to a first screenful.
 *
 * The full list is every emoji in the palette that anybody has ever posted, and
 * the palette is over fifty glyphs long — run out in full it is the tallest
 * thing on the page by some margin, and the tail of it is a column of ones.
 * The "•••" card is the twelfth cell of the grid rather than a bar underneath
 * it, so the control sits where the list stops instead of after a run of
 * whitespace at the end of a ragged final row.
 */
function EmojiUsage({ stats }: { stats: { emoji: string; count: number }[] }) {
  const [expanded, setExpanded] = useState(false);

  const rows = Array.isArray(stats) ? stats : [];
  if (rows.length === 0) {
    return <p className={styles.noDataMessage}>Nobody has picked an emoji yet.</p>;
  }

  const overflow = Math.max(0, rows.length - EMOJI_PREVIEW);
  const visible = expanded ? rows : rows.slice(0, EMOJI_PREVIEW);

  return (
    <div className={styles.emojiGrid}>
      {visible.map((emojiStat, index) => (
        <div key={index} className={styles.emojiCard}>
          <div className={styles.emoji} data-tone={toneFor(emojiStat.emoji)}>
            {emojiStat.emoji}
          </div>
          <div className={styles.emojiCount}>{emojiStat.count.toLocaleString()}</div>
        </div>
      ))}

      {overflow > 0 && (
        // No aria-controls: the button is inside the grid it opens, and a
        // control pointing at its own container is a circular reference rather
        // than a useful one. aria-expanded carries the state, and the label
        // says what pressing it does — the glyph is decoration on top of that,
        // which is why it is hidden rather than left to be announced as
        // "bullet bullet bullet".
        <button
          type="button"
          className={`${styles.emojiCard} ${styles.emojiMore}`}
          aria-expanded={expanded}
          aria-label={expanded ? 'Show fewer emoji' : `Show ${overflow} more emoji`}
          onClick={() => setExpanded((open) => !open)}
        >
          <span className={styles.emoji} aria-hidden="true">
            {expanded ? '▲︎' : '•••'}
          </span>
          <span className={styles.emojiCount} aria-hidden="true">
            {expanded ? 'Less' : `+${overflow}`}
          </span>
        </button>
      )}
    </div>
  );
}