'use client';

import { useState, useEffect, useId } from 'react';
import Link from 'next/link';
import styles from './stats.module.css';
import { fetchJson, isAbortError, errorMessage } from '@/lib/fetch-json';
import { toneFor } from '@/lib/emoji-tone';
import EmojiTrends from '@/components/EmojiTrends';
import FundraiserBar from '@/components/FundraiserBar';
import LiveOdometer from '@/components/LiveOdometer';
import { ORG_NAME, formatUsd } from '@/lib/fundraiser';
import { useFundraiserTotal } from '@/lib/useFundraiserTotal';
import type { EmojiTrend } from '@/lib/types/stats';

interface StatsData {
  totalCount: number;
  flushesPerDay: number;
  chartData: { date: string; count: number }[];
  leaderboard: { did: string; count: number; handle?: string; supabaseCount?: number }[];
  totalFlushers: number;
  monthlyActiveFlushers: number;
  dailyActiveFlushers: number;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
        <h1>Plumbing Stats</h1>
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
          {loading ? 'Loading...' : 'Refresh Stats'}
        </button>
        <Link href="/" className={styles.homeLink}>
          Back to Feed
        </Link>
      </div>

      {error && (
        <div className={styles.error}>
          Error: {error}
        </div>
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
            <h2>Overall Flush Activity</h2>
            <div className={styles.statsGrid}>
              <div className={styles.statCard}>
                <div className={styles.statValue}>{statsData.totalCount.toLocaleString()}</div>
                <div className={styles.statLabel}>Total flushes</div>
              </div>
              <div className={styles.statCard}>
                <div className={styles.statValue}>{statsData.flushesPerDay.toLocaleString()}</div>
                <div className={styles.statLabel}>Flushes per day</div>
              </div>
              <div className={styles.statCard}>
                <div className={styles.statValue}>{statsData.totalFlushers.toLocaleString()}</div>
                <div className={styles.statLabel}>Total flushers</div>
              </div>
              <div className={styles.statCard}>
                <div className={styles.statValue}>{statsData.monthlyActiveFlushers.toLocaleString()}</div>
                <div className={styles.statLabel}>Monthly active flushers</div>
              </div>
              <div className={styles.statCard}>
                <div className={styles.statValue}>{statsData.dailyActiveFlushers.toLocaleString()}</div>
                <div className={styles.statLabel}>Daily active flushers (avg)</div>
              </div>
            </div>
          </section>

          {/* The fundraiser, directly under the totals it is measured against.
              The two numbers are printed side by side because that juxtaposition
              is the whole point of putting this on a stats page: this is how
              much flushing has happened, and this is what came of it.

              Deliberately not a per-flush pledge, and the copy is careful not
              to imply one — nobody's flush generates a donation. They are two
              true numbers about the same community, next to each other.

              The odometer is the same component the home masthead used to
              carry. Here it is fed a fixed total rather than a live one, so it
              paints its tiles and never rolls; the roll only runs when the
              value it is holding changes. */}
          <section className={styles.fundraiserSection}>
            <h2>The Fundraiser</h2>
            <div className={styles.fundraiserTie}>
              <LiveOdometer value={statsData.totalCount} label="flushes posted" />
              {/* Reads the published record through the same shared store the
                  bar below does, so the two cannot disagree and the page still
                  only makes one request for the figure. While it is loading,
                  and if there is no total, this says what is true without a
                  number in it rather than showing a placeholder — it is a
                  sentence, and half a sentence is not a loading state. */}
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
            <h2>Monthly Activity</h2>
            {statsData.chartData.length > 0 ? (
              <>
                <div className={styles.chartContainer}>
                  {statsData.chartData.map((dataPoint, index) => {
                    // Calculate height percentage (max of 100%)
                    const maxCount = Math.max(...statsData.chartData.map(d => d.count));
                    const heightPercent = dataPoint.count === 0 ? 0 : Math.min(100, (dataPoint.count / maxCount) * 100);
                    
                    return (
                      <div
                        key={index}
                        className={styles.chartBar}
                        style={{ height: `${heightPercent}%` }}
                        title={`${dataPoint.date}: ${dataPoint.count} flushes`}
                      />
                    );
                  })}
                </div>
                
                <div className={styles.chartLegend}>
                  <span className={styles.chartLegendItem}>
                    {statsData.chartData.length > 0 ? (() => {
                      const [year, month] = statsData.chartData[0].date.split('-');
                      const date = new Date(parseInt(year), parseInt(month) - 1);
                      return date.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
                    })() : ''}
                  </span>
                  <span className={styles.chartLegendItem}>
                    {statsData.chartData.length > 0 ? (() => {
                      const [year, month] = statsData.chartData[statsData.chartData.length - 1].date.split('-');
                      const date = new Date(parseInt(year), parseInt(month) - 1);
                      return date.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
                    })() : ''}
                  </span>
                </div>
              </>
            ) : (
              <p className={styles.noDataMessage}>Not enough data to display activity chart</p>
            )}
          </section>

          {/* Leaderboard */}
          <section className={styles.leaderboardSection}>
            <h2>Top Flushers</h2>
            {statsData.leaderboard.length > 0 ? (
              <div className={styles.leaderboard}>
                <div className={styles.leaderboardHeader}>
                  <span className={styles.rank}>Rank</span>
                  <span className={styles.user}>User</span>
                  <span className={styles.count}>Flushes</span>
                </div>
                {statsData.leaderboard.map((item, index) => {
                  // Determine rank style class based on position
                  let rankClass = '';
                  if (index === 0) rankClass = styles.topRank;
                  else if (index === 1) rankClass = styles.secondRank;
                  else if (index === 2) rankClass = styles.thirdRank;
                  
                  return (
                    <div key={index} className={`${styles.leaderboardItem} ${rankClass}`}>
                      <span className={styles.rank}>#{index + 1}</span>
                      <span className={styles.user}>
                        {item.handle ? (
                          <Link href={`/profile/${item.handle}`} title={`@${item.handle}`}>
                            @{item.handle}
                          </Link>
                        ) : (
                          <span className={styles.unknownUser}>
                            {item.did.substring(0, 10)}...
                          </span>
                        )}
                      </span>
                      <span className={styles.count}>{item.count}</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className={styles.noDataMessage}>No leaderboard data available</p>
            )}
          </section>
          
          {/* Emoji Statistics */}
          <section className={styles.emojiSection}>
            <h2>Emoji Usage</h2>
            {statsData.emojiStats && statsData.emojiStats.length > 0 ? (
              <div className={styles.emojiGrid}>
                {statsData.emojiStats.map((emojiStat, index) => (
                  <div key={index} className={styles.emojiCard}>
                    <div className={styles.emoji} data-tone={toneFor(emojiStat.emoji)}>
                      {emojiStat.emoji}
                    </div>
                    <div className={styles.emojiCount}>{emojiStat.count}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className={styles.noDataMessage}>No emoji data available</p>
            )}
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
              <span className={styles.trendsHeadingText}>Emoji Trends</span>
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
                const statsText = `There have been ${statsData.totalCount} flushes by ${statsData.totalFlushers} unique users on @flushes.app! We have ${statsData.monthlyActiveFlushers} monthly active flushers and ${statsData.dailyActiveFlushers} daily active flushers on average. Check out the stats: https://flushes.app/stats`;
                window.open(`https://bsky.app/intent/compose?text=${encodeURIComponent(statsText)}`, '_blank');
              }}
            >
              Share These Stats
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.emptyState}>
          <p>No stats data available</p>
        </div>
      )}
    </div>
  );
}