'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import styles from './stats.module.css';
import { fetchJson, isAbortError, errorMessage } from '@/lib/fetch-json';

interface StatsData {
  totalCount: number;
  flushesPerDay: number;
  chartData: { date: string; count: number }[];
  leaderboard: { did: string; count: number; handle?: string; supabaseCount?: number }[];
  plumberFlushCount: number;
  totalFlushers: number;
  monthlyActiveFlushers: number;
  dailyActiveFlushers: number;
  emojiStats: { emoji: string; count: number }[];
}

export default function StatsPage() {
  const [statsData, setStatsData] = useState<StatsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  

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
      <div className={styles.statsHeader}>
        <h2>Plumbing Stats 🪠</h2>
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
                <div className={styles.statValue}>{statsData.plumberFlushCount.toLocaleString()}</div>
                <div className={styles.statLabel}>Plumber test flushes</div>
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
                    <div className={styles.emoji}>{emojiStat.emoji}</div>
                    <div className={styles.emojiCount}>{emojiStat.count}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className={styles.noDataMessage}>No emoji data available</p>
            )}
          </section>
          
          <div className={styles.shareSection}>
            <button 
              className={styles.shareButton}
              onClick={() => {
                // Generate share text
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