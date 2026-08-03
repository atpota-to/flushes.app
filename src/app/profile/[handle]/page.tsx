'use client';

import { useState, useEffect, useId, useMemo } from 'react';
import { useParams } from 'next/navigation';
import Image from 'next/image';
import Link from 'next/link';
import styles from './profile.module.css';
import { sanitizeText, containsBannedWords } from '@/lib/content-filter';
import { formatRelativeTime } from '@/lib/time-utils';
import { useAuth } from '@/lib/auth-context';
import EditFlushModal from '@/components/EditFlushModal';
import { Skeleton, FeedRowSkeleton } from '@/components/Skeleton';
import StreakBadge from '@/components/StreakBadge';
import ContributionGraph from '@/components/ContributionGraph';
import AchievementGrid from '@/components/AchievementGrid';
import FlushBuddies from '@/components/FlushBuddies';
import { computeAchievements } from '@/lib/achievements';
import { isAllowedEmoji } from '@/lib/flush-emoji';
import { parseAtUri } from '@/lib/types/flush';
import type { FlushEntry } from '@/lib/types/flush';
import type { ProfileStats } from '@/lib/types/stats';
import { fetchJson, isAbortError, errorMessage } from '@/lib/fetch-json';
import { useFlushActions } from '@/lib/useFlushActions';
import { toneFor } from '@/lib/emoji-tone';

/**
 * ## Why this page has two data sources
 *
 * The flush list is crawled straight from the account's own PDS
 * (`com.atproto.repo.listRecords`, below). That repo is the only authority on
 * *what this person wrote*: it is their data, it is current the instant they
 * write it, and it stays readable whether or not our index is up. Everything
 * rendered as a flush — the text, the emoji, the edit and delete controls —
 * comes from there and nowhere else.
 *
 * The streak, the year grid, the badges and the buddy list come instead from
 * `/api/flushes/profile-stats`, which reads the Supabase mirror. Those are
 * questions about *how much, when, and alongside whom*, and two of them cannot
 * be answered from one repo at all: a buddy is a coincidence between two
 * people's timelines, and finding it needs every flusher's rows, not this
 * one's. The rest could in principle be recomputed here from the crawl, but
 * the index has already done it in SQL over the whole history rather than over
 * the most recent MAX_PROFILE_RECORDS, so it is both cheaper and more complete.
 *
 * The two can therefore disagree — a flush written seconds ago is in the repo
 * before the firehose consumer has mirrored it, so the list can be one ahead of
 * the streak. That is the right way round: the newer, smaller number is the one
 * attached to the thing you can see.
 */

/**
 * Ceiling on the profile crawl. The loop had no cap at all, so a PDS that
 * returns a non-advancing cursor spins the tab forever, and an account with
 * thousands of flushes made the page do that many sequential round trips
 * before rendering anything.
 */
const MAX_PROFILE_RECORDS = 2000;

/**
 * How many flushes the feed puts in the DOM at once. The page used to render
 * every record it had crawled — up to MAX_PROFILE_RECORDS nodes — in a single
 * pass; the rest are now behind "Load more".
 */
const FEED_PAGE_SIZE = 25;

/**
 * Hard ceiling on the number of bars in the activity chart. The window is
 * derived from the data (first month with a flush through the current month),
 * and a single record with a bogus createdAt would otherwise stretch that to
 * hundreds of hairline bars.
 */
const MAX_CHART_MONTHS = 24;

// Interface for emoji statistics
interface EmojiStat {
  emoji: string;
  count: number;
}

/** One record as com.atproto.repo.listRecords returns it. */
interface PdsRecord {
  uri: string;
  cid: string;
  value: {
    text?: string;
    emoji?: string;
    createdAt: string;
  };
}

interface RollUpData {
  /** The calendar year these numbers describe; derived, never hardcoded. */
  year: number;
  totalFlushes: number;
  daysActive: number;
  topEmoji: string;
  topEmojiCount: number;
  mostFlushesInDay: number;
  activeStreak: number;
  mostActiveMonth: string;
  avgStatusLength: number;
  mostFrequentTime: string;
}

/** `YYYY-MM` for a date, the key both the chart and the month tally use. */
const monthKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

/** `YYYY-MM-DD` for a date. */
const dayKey = (date: Date) =>
  `${monthKey(date)}-${String(date.getDate()).padStart(2, '0')}`;

const formatMonthKey = (key: string, withYear = false) => {
  const [year, month] = key.split('-');
  const date = new Date(parseInt(year), parseInt(month) - 1);
  return date.toLocaleDateString(
    undefined,
    withYear ? { month: 'short', year: 'numeric' } : { month: 'short' },
  );
};

const formatHour = (hour: number) => {
  const period = hour >= 12 ? 'pm' : 'am';
  const displayHour = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
  return `${displayHour} ${period}`;
};

/** Records the PDS returned, filtered and mapped onto the shape the UI renders. */
const toFlushEntries = (
  records: PdsRecord[],
  did: string,
  handle: string,
): FlushEntry[] =>
  records
    .map((record): FlushEntry | null => {
      const text = record.value.text || '';
      if (containsBannedWords(text)) return null;

      return {
        id: record.uri,
        uri: record.uri,
        cid: record.cid,
        authorDid: did,
        authorHandle: handle,
        text: sanitizeText(text),
        emoji: record.value.emoji || '🚽',
        createdAt: record.value.createdAt,
      };
    })
    .filter((entry): entry is FlushEntry => entry !== null);

export default function ProfilePage() {
  const params = useParams();
  const handle = params.handle as string;
  const { session, isAuthenticated } = useAuth();

  const activityHeadingId = useId();

  const [entries, setEntries] = useState<FlushEntry[]>([]);
  const [visibleCount, setVisibleCount] = useState(FEED_PAGE_SIZE);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  /** The account's DID, as resolved by the crawl below. Null until it lands. */
  const [did, setDid] = useState<string | null>(null);
  const [profileStats, setProfileStats] = useState<ProfileStats | null>(null);
  const [statsFailed, setStatsFailed] = useState(false);
  const [profileLoading, setProfileLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [flushesPerDay, setFlushesPerDay] = useState<number>(0);
  const [chartData, setChartData] = useState<{date: string, count: number}[]>([]);
  const [emojiStats, setEmojiStats] = useState<EmojiStat[]>([]);
  const [rollUpData, setRollUpData] = useState<RollUpData | null>(null);
  const {
    editingFlush,
    setEditingFlush,
    actionError,
    actionSuccess,
    handleUpdate: handleUpdateFlush,
    handleDelete: handleDeleteFlush,
  } = useFlushActions({
    session,
    setEntries,
    // This surface shows its own total, so it has to follow the deletion.
    onDeleted: () => setTotalCount((n) => Math.max(0, n - 1)),
  });
  // Match Bluesky's API response format
  interface ProfileData {
    did: string;
    handle: string;
    displayName?: string;
    description?: string;
    avatar?: string;
    banner?: string;
    followersCount?: number;
    followsCount?: number;
    postsCount?: number;
    indexedAt?: string;
    viewer?: unknown;
  }
  const [profileData, setProfileData] = useState<ProfileData | null>(null);

  useEffect(() => {
    // Abort both on unmount or when the handle changes, so navigating between
    // profiles can't let a slow earlier crawl overwrite the newer one.
    const controller = new AbortController();
    fetchUserStatuses(controller.signal);
    fetchProfileData(controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handle]);

  /**
   * The index side of the page, fired once the crawl has resolved a DID —
   * which is the only identifier `/api/flushes/profile-stats` accepts, and the
   * reason this hangs off `did` rather than off `handle`.
   *
   * Unlike the `/api/flush/*` interaction routes, this one is not the
   * always-200 kind: it answers 400 for a DID it will not accept and 500 when
   * the RPC fails, and neither body carries any of the fields below. `fetchJson`
   * is what checks `response.ok` before parsing — a plain `await res.json()`
   * here would hand `{ error }` to `computeAchievements` as if it were stats.
   * A failure takes the whole block out of the DOM rather than rendering an
   * empty streak and an empty graph, which would read as "this person has never
   * flushed" on a page listing their flushes.
   */
  useEffect(() => {
    if (!did) return;

    const controller = new AbortController();

    const load = async () => {
      try {
        // The 200 body IS the ProfileStats object, at the top level. This route
        // is the odd one out: its siblings wrap in { interactions } /
        // { reactions } / { replies } / { ordinals }, so there is nothing to
        // destructure here.
        const stats = await fetchJson<ProfileStats>(
          `/api/flushes/profile-stats?did=${encodeURIComponent(did)}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setProfileStats(stats);
      } catch (err) {
        if (isAbortError(err)) return;
        console.error('Error fetching profile stats:', err);
        setStatsFailed(true);
      }
    };

    void load();
    return () => controller.abort();
  }, [did]);

  // Function to fetch the user's profile data directly
  const fetchProfileData = async (signal?: AbortSignal) => {
    try {
      setProfileLoading(true);
      setProfileError(null);
      setProfileData(null);

      // The handle could be either a DID or a regular handle
      // Bluesky API's getProfile endpoint accepts both
      const actor = handle;

      // Fetch profile data directly from Bluesky API
      const profile = await fetchJson<ProfileData>(
        `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(actor)}`,
        { signal },
      );
      setProfileData(profile);
    } catch (error) {
      if (isAbortError(error)) return;
      console.error("Error fetching profile:", error);
      setProfileError(errorMessage(error));
    } finally {
      // An abort means a newer request owns the view; clearing the flag here
      // would drop it back to "loaded" while that request is still running.
      if (!signal?.aborted) setProfileLoading(false);
    }
  };

  // Function to fetch the user's statuses
  const fetchUserStatuses = async (signal?: AbortSignal) => {
    try {
      setLoading(true);
      setError(null);
      // The feed now renders mid-crawl, so a handle change has to clear the
      // previous profile's flushes rather than leave them under the new name.
      setEntries([]);
      setTotalCount(0);
      setVisibleCount(FEED_PAGE_SIZE);
      setRollUpData(null);
      setChartData([]);
      setEmojiStats([]);
      setFlushesPerDay(0);
      // Clearing the DID is what retires the previous profile's stats: the
      // effect above is keyed on it, so the index block drops back to its
      // loading state instead of leaving one account's streak under another
      // account's name.
      setDid(null);
      setProfileStats(null);
      setStatsFailed(false);

      // Step 1: Resolve handle to DID
      console.log(`Resolving handle ${handle} to DID...`);
      const resolveData = await fetchJson<{ did: string }>(
        `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`,
        { signal },
      );
      const did = resolveData.did;
      console.log(`Resolved handle ${handle} to DID: ${did}`);
      // Published as state as well as used locally: it is what the index-side
      // effect above waits on, and it is available here long before the crawl
      // has finished paging, so the two requests overlap.
      setDid(did);

      // Step 2: Get PDS endpoint from PLC directory
      console.log(`Getting PDS endpoint for DID ${did}...`);
      const plcResponse = await fetch(`https://plc.directory/${did}/data`, { signal });

      if (!plcResponse.ok) {
        throw new Error(`Failed to get PDS endpoint: ${plcResponse.statusText}`);
      }

      const plcData = await plcResponse.json();
      console.log('PLC directory data:', plcData);

      // Find the PDS service
      const pdsService = plcData.services?.atproto_pds;

      if (!pdsService?.endpoint) {
        throw new Error('No PDS service endpoint found');
      }

      // Extract the hostname from the PDS endpoint
      const serviceUrl = new URL(pdsService.endpoint);
      const servicePds = serviceUrl.hostname;
      const serviceEndpoint = `https://${servicePds}`;
      console.log(`Using PDS endpoint: ${serviceEndpoint}`);

      // Step 3: Fetch records from PDS
      const userEntries: FlushEntry[] = [];
      let fetchedRecords = 0;
      let cursor: string | undefined;
      let hasMore = true;

      while (hasMore) {
        const listRecordsUrl = `${serviceEndpoint}/xrpc/com.atproto.repo.listRecords?repo=${encodeURIComponent(did)}&collection=im.flushing.right.now&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
        console.log(`Fetching records from: ${listRecordsUrl}`);

        const recordsData = await fetchJson<{ records: PdsRecord[]; cursor?: string }>(
          listRecordsUrl,
          { signal },
        );
        console.log(`Fetched ${recordsData.records.length} records${cursor ? ' (next page)' : ''}`);

        // A response can land in the moment between the abort and the rejection
        // it causes; don't push it into the view the next crawl just reset.
        if (signal?.aborted) return;

        // Publish each page as it arrives. The whole crawl used to be awaited
        // before anything rendered, so an account with a long history stared at
        // a spinner for every sequential round trip.
        const pageEntries = toFlushEntries(recordsData.records, did, handle);
        userEntries.push(...pageEntries);
        setEntries((current) => [...current, ...pageEntries]);
        setTotalCount((current) => current + pageEntries.length);

        fetchedRecords += recordsData.records.length;

        // Check if we have more pages
        cursor = recordsData.cursor;
        hasMore =
          !!cursor && recordsData.records.length === 100 && fetchedRecords < MAX_PROFILE_RECORDS;

        if (hasMore) {
          console.log(`More records available, cursor: ${cursor}`);
        } else {
          console.log('No more records to fetch');
        }
      }

      console.log(`Total records fetched: ${fetchedRecords}`);

      // Only entries with a parseable timestamp can be placed on a calendar.
      const datedEntries = userEntries
        .map((entry) => ({ entry, date: new Date(entry.createdAt) }))
        .filter(({ date }) => !Number.isNaN(date.getTime()));

      // The roll-up year is the most recent year the account actually flushed
      // in. It was pinned to 2025, so the section froze on a year that had
      // already passed and showed nothing at all to anyone who started later.
      const rollUpYear = datedEntries.length > 0
        ? Math.max(...datedEntries.map(({ date }) => date.getFullYear()))
        : null;
      const rollUpEntries = rollUpYear === null
        ? []
        : datedEntries.filter(({ date }) => date.getFullYear() === rollUpYear);

      // Calculate roll-up statistics for that year
      if (rollUpYear !== null && rollUpEntries.length > 0) {
        const activeDays = new Set<string>();
        const hourCounts = new Map<number, number>();
        const monthCounts = new Map<string, number>();
        const dayCounts = new Map<string, number>();
        const rollUpEmojiCounts = new Map<string, number>();
        let totalStatusLength = 0;

        rollUpEntries.forEach(({ entry, date }) => {
          const day = dayKey(date);
          const month = monthKey(date);
          // Date#getHours is the *viewer's* timezone: the lexicon record carries
          // no timezone, only an instant, so there is nothing to shift it back
          // by. Labelled as local time in the UI until the record grows a `tz`
          // field, which is the only real fix.
          const hour = date.getHours();

          activeDays.add(day);

          // Track hour frequency
          hourCounts.set(hour, (hourCounts.get(hour) || 0) + 1);

          // Track month frequency
          monthCounts.set(month, (monthCounts.get(month) || 0) + 1);

          // Track daily counts for max in a day
          dayCounts.set(day, (dayCounts.get(day) || 0) + 1);

          // Track emoji usage
          const emoji = entry.emoji?.trim() || '🚽';
          if (isAllowedEmoji(emoji)) {
            rollUpEmojiCounts.set(emoji, (rollUpEmojiCounts.get(emoji) || 0) + 1);
          } else {
            rollUpEmojiCounts.set('🚽', (rollUpEmojiCounts.get('🚽') || 0) + 1);
          }

          // Track status length
          if (entry.text) {
            totalStatusLength += entry.text.length;
          }
        });

        // Most frequent time of day
        let mostFrequentHour = 0;
        let maxHourCount = 0;
        hourCounts.forEach((count, hour) => {
          if (count > maxHourCount) {
            maxHourCount = count;
            mostFrequentHour = hour;
          }
        });

        // Most active month
        let mostActiveMonth = '';
        let maxMonthCount = 0;
        monthCounts.forEach((count, month) => {
          if (count > maxMonthCount) {
            maxMonthCount = count;
            mostActiveMonth = month;
          }
        });

        // Most flushes in a single day
        const mostFlushesInDay = Math.max(...Array.from(dayCounts.values()));

        // Calculate active streak (consecutive days)
        const sortedDates = Array.from(activeDays).sort();
        let currentStreak = 1;
        let maxStreak = 1;

        for (let i = 1; i < sortedDates.length; i++) {
          const prevDate = new Date(sortedDates[i - 1]);
          const currDate = new Date(sortedDates[i]);
          const diffTime = Math.abs(currDate.getTime() - prevDate.getTime());
          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

          if (diffDays === 1) {
            currentStreak++;
            maxStreak = Math.max(maxStreak, currentStreak);
          } else {
            currentStreak = 1;
          }
        }

        // Top emoji
        let topEmoji = '🚽';
        let topEmojiCount = 0;
        rollUpEmojiCounts.forEach((count, emoji) => {
          if (count > topEmojiCount) {
            topEmojiCount = count;
            topEmoji = emoji;
          }
        });

        // Average status length
        const withText = rollUpEntries.filter(({ entry }) => entry.text).length;
        const avgStatusLength = withText > 0
          ? Math.round(totalStatusLength / withText)
          : 0;

        setRollUpData({
          year: rollUpYear,
          totalFlushes: rollUpEntries.length,
          daysActive: activeDays.size,
          topEmoji,
          topEmojiCount,
          mostFlushesInDay,
          activeStreak: maxStreak,
          mostActiveMonth: mostActiveMonth ? formatMonthKey(mostActiveMonth) : 'N/A',
          avgStatusLength,
          mostFrequentTime: formatHour(mostFrequentHour)
        });
      } else {
        setRollUpData(null);
      }

      // Calculate emoji statistics
      const emojiCounts = new Map<string, number>();
      userEntries.forEach((entry: FlushEntry) => {
        const emoji = entry.emoji?.trim() || '🚽';
        if (isAllowedEmoji(emoji)) {
          emojiCounts.set(emoji, (emojiCounts.get(emoji) || 0) + 1);
        } else {
          emojiCounts.set('🚽', (emojiCounts.get('🚽') || 0) + 1);
        }
      });

      const emojiStats = Array.from(emojiCounts.entries())
        .map(([emoji, count]): EmojiStat => ({ emoji, count }))
        .sort((a, b) => b.count - a.count);

      setEmojiStats(emojiStats);

      // Calculate statistics and chart data
      if (datedEntries.length > 0) {
        // Calculate actual active days count (days with at least one flush)
        const dateSet = new Set<string>();
        datedEntries.forEach(({ date }) => dateSet.add(dayKey(date)));

        // Calculate true average: total flushes divided by number of active days
        const activeDaysCount = Math.max(1, dateSet.size);
        const perDay = parseFloat((datedEntries.length / activeDaysCount).toFixed(1));
        setFlushesPerDay(perDay);

        // Generate chart data (group by month).
        //
        // The window runs from the first month with a flush to the current
        // month, so it follows the calendar. It used to be pinned to Jan-Dec
        // 2025: once the year turned, later months fell outside the zero-fill
        // and were appended as an unlabelled tail past the December bar.
        const chartDataMap = new Map<string, number>();
        const now = new Date();
        const firstEntryDate = datedEntries.reduce(
          (earliest, { date }) => (date < earliest ? date : earliest),
          datedEntries[0].date,
        );

        const oldestAllowed = new Date(
          now.getFullYear(),
          now.getMonth() - (MAX_CHART_MONTHS - 1),
          1,
        );
        const firstEntryMonth = new Date(
          firstEntryDate.getFullYear(),
          firstEntryDate.getMonth(),
          1,
        );
        const startMonth = firstEntryMonth > oldestAllowed ? firstEntryMonth : oldestAllowed;
        const endMonth = new Date(now.getFullYear(), now.getMonth(), 1);

        const cursorMonth = new Date(startMonth);
        while (cursorMonth <= endMonth) {
          chartDataMap.set(monthKey(cursorMonth), 0);
          cursorMonth.setMonth(cursorMonth.getMonth() + 1);
        }

        // Count into the zero-filled window; anything older than it is off the
        // left edge of the chart and is deliberately dropped.
        datedEntries.forEach(({ date }) => {
          const month = monthKey(date);
          if (chartDataMap.has(month)) {
            chartDataMap.set(month, chartDataMap.get(month)! + 1);
          }
        });

        // Convert map to array and sort by date
        const chartDataArray = Array.from(chartDataMap.entries())
          .map(([month, count]): {date: string, count: number} => ({ date: month, count }))
          .sort((a, b) => a.date.localeCompare(b.date));

        setChartData(chartDataArray);
      } else {
        setFlushesPerDay(0);
        setChartData([]);
      }
    } catch (err) {
      // An abort is a handle change or an unmount, not a failure to report.
      if (isAbortError(err)) return;
      console.error('Error fetching profile:', err);
      setError(errorMessage(err) || 'Failed to load profile');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  };

  // Check if the current user owns this profile
  const isOwnProfile = () => {
    if (!session || !profileData) return false;
    return session.sub === profileData.did;
  };

  // The handle from the URL is known before the profile request resolves, so
  // the heading never has to say "Loading...".
  const fallbackTitle = handle.startsWith('did:') ? 'Profile' : `@${handle}`;
  const profileTitle = profileData?.displayName || (profileData ? `@${profileData.handle}` : fallbackTitle);
  const avatarInitial = (profileData?.displayName || profileData?.handle || handle)
    .replace(/^@/, '')
    .charAt(0)
    .toUpperCase();

  // Hoisted out of the bar loop, which recomputed the maximum once per bar.
  const chartMax = chartData.reduce((max, point) => Math.max(max, point.count), 0);

  const visibleEntries = entries.slice(0, visibleCount);
  const remainingCount = entries.length - visibleEntries.length;
  // Nothing to show yet: skeletons stand in for the rows that are coming.
  const showFeedSkeletons = loading && entries.length === 0;

  /**
   * The permalink route resolves its `<handle>` segment through
   * `com.atproto.identity.resolveHandle`, which does not take a DID — so a
   * profile opened as `/profile/did:plc:…` cannot build one until the Bluesky
   * profile request has come back with the real handle, and links to nowhere
   * until it does rather than to a page that 404s.
   */
  const permalinkHandle =
    profileData?.handle || (handle.startsWith('did:') ? null : handle);

  const flushPermalink = (uri: string): string | null => {
    if (!permalinkHandle) return null;
    const rkey = parseAtUri(uri)?.rkey;
    if (!rkey) return null;
    return `/flush/${encodeURIComponent(permalinkHandle)}/${encodeURIComponent(rkey)}`;
  };

  // Recomputed only when the stats change, not on every page of the crawl:
  // fifteen badges over five arrays is cheap, but the crawl re-renders this
  // component once per hundred records.
  const achievements = useMemo(
    () => (profileStats ? computeAchievements(profileStats) : []),
    [profileStats],
  );

  /**
   * Three states, not two. The block is skeletons while the DID is resolving
   * and the request is out; it is gone entirely when the index could not answer
   * (a 400, a 500, a dead network) or when the handle never resolved to a DID
   * at all, because there is then nothing to ask about. It never renders zeroes
   * it did not get from the index.
   */
  const statsUnavailable = statsFailed || (error !== null && did === null);
  const statsLoading = profileStats === null;

  return (
    <div className={styles.container}>

      {/* Action messages */}
      {actionError && (
        <div className={styles.actionError}>
          {actionError}
        </div>
      )}

      {actionSuccess && (
        <div className={styles.actionSuccess}>
          {actionSuccess}
        </div>
      )}

      {/* Edit Modal */}
      <EditFlushModal
        isOpen={editingFlush !== null}
        flushData={editingFlush ? {
          uri: editingFlush.uri,
          text: editingFlush.text,
          emoji: editingFlush.emoji,
          created_at: editingFlush.createdAt
        } : null}
        onSave={handleUpdateFlush}
        onDelete={handleDeleteFlush}
        onClose={() => setEditingFlush(null)}
      />

      <div className={styles.profileHeader}>
        <div className={styles.profileInfo}>
          <div className={styles.identity}>
            {profileLoading ? (
              // --r-pill, not the old --radius-full alias; 64px is the avatar's
              // own intrinsic size, so nothing reflows when it lands.
              <Skeleton width="64px" height="64px" radius="var(--r-pill)" />
            ) : profileData?.avatar ? (
              // Fixed intrinsic size: the avatar is fetched over the network and
              // would otherwise reflow the heading next to it when it lands.
              <Image
                className={styles.avatar}
                src={profileData.avatar}
                alt=""
                width={64}
                height={64}
              />
            ) : (
              <span className={styles.avatarFallback} aria-hidden="true">
                {avatarInitial}
              </span>
            )}

            <div className={styles.identityText}>
              <h1 className={`${styles.profileTitle} font-bold`}>{profileTitle}</h1>
              {profileData?.displayName && (
                <p className={`${styles.profileHandle} font-medium`}>@{profileData.handle}</p>
              )}
              {profileLoading && (
                <span role="status" className={styles.visuallyHidden}>
                  Loading profile
                </span>
              )}
            </div>
          </div>

          {profileError && (
            <p className={styles.smallError}>Unable to load profile details</p>
          )}

          {profileData?.description && (
            <p className={`${styles.description} font-regular`}>{profileData.description}</p>
          )}

     <div>
           View account on{' '}
           <a
             href={profileData ? `https://anisota.net/profile/${profileData.handle}` : `https://anisota.net/profile/${handle}`}
             target="_blank"
             rel="noopener noreferrer"
             className={styles.viewOnBluesky}
           >
             Anisota
           </a>
           {' '}or{' '}
           <a
             href={profileData ? `https://bsky.app/profile/${profileData.handle}` : `https://bsky.app/profile/${handle}`}
             target="_blank"
             rel="noopener noreferrer"
             className={styles.viewOnBluesky}
           >
             Bluesky
           </a>
         </div>
        </div>
      </div>

      {error && <div className={styles.error}>{error}</div>}

      {/* The index side of the page. Everything below this block is the PDS
          crawl; see the note at the top of the file for which owns what. */}
      {!statsUnavailable && (
        <div className={styles.insights}>
          <section className={styles.activity} aria-labelledby={activityHeadingId}>
            <h2 id={activityHeadingId} className={styles.activityHeading}>
              Streak and activity
            </h2>

            <div className={styles.activityCards}>
              <StreakBadge
                currentStreak={profileStats?.currentStreak ?? 0}
                longestStreak={profileStats?.longestStreak ?? 0}
                activeToday={profileStats?.streakActiveToday ?? false}
                loading={statsLoading}
              />

              {/* The grid itself is laid out by `buildContributionGraph`, which
                  this component calls on the `days` it is handed — the library
                  is the only thing in the app that does date arithmetic for
                  this, and it does it in UTC. Building it here as well would be
                  a second copy of that layout with nowhere to send it. */}
              <ContributionGraph
                days={profileStats?.days ?? []}
                loading={statsLoading}
                className={styles.graph}
              />
            </div>
          </section>

          <AchievementGrid achievements={achievements} loading={statsLoading} />

          <FlushBuddies buddies={profileStats?.buddies ?? []} loading={statsLoading} />
        </div>
      )}

      {!loading && !error && (
        <section className={styles.statsSection}>
          <h2 className={styles.statsHeader}>Flushing Statistics</h2>
          <p className={styles.statDetails}>
            {totalCount} total {totalCount === 1 ? 'flush' : 'flushes'}
            {flushesPerDay > 0 && `, averaging ${flushesPerDay} ${flushesPerDay === 1 ? 'flush' : 'flushes'} per active day`}
          </p>

          {/* chartMax of 0 means the window is zero-filled but every bar is
              empty, which used to render as a silent blank chart. */}
          {chartMax > 0 ? (
            <>
              <div className={styles.chartContainer}>
                {chartData.map((dataPoint, index) => {
                  // Calculate height percentage (max of 100%)
                  const heightPercent = dataPoint.count === 0 ? 0 : Math.min(100, (dataPoint.count / chartMax) * 100);

                  return (
                    <div
                      key={index}
                      className={styles.chartBar}
                      style={{ height: `${heightPercent}%` }}
                      title={`${formatMonthKey(dataPoint.date, true)}: ${dataPoint.count} ${dataPoint.count === 1 ? 'flush' : 'flushes'}`}
                    />
                  );
                })}
              </div>

              <div className={styles.chartLegend}>
                <span className={styles.chartLegendItem}>
                  {formatMonthKey(chartData[0].date, true)}
                </span>
                <span className={styles.chartLegendItem}>
                  {formatMonthKey(chartData[chartData.length - 1].date, true)}
                </span>
              </div>

              <button
                className={styles.shareStatsButton}
                onClick={() => {
                  // Open a new window to compose a post on Bluesky
                  // Use handle from profile data if available, otherwise use the URL parameter
                      const shareHandle = profileData?.handle || handle;
                      const statsText = `I've made ${totalCount} decentralized ${totalCount === 1 ? 'flush' : 'flushes'}${flushesPerDay > 0 ? ` (averaging ${flushesPerDay} per active day)` : ''} on @flushes.app. Flush with me here: https://flushes.app/profile/${shareHandle}`;
                  window.open(`https://bsky.app/intent/compose?text=${encodeURIComponent(statsText)}`, '_blank');
                }}
              >
                Share My Stats
              </button>
            </>
          ) : (
            <p className={styles.noDataMessage}>Not enough data to display activity chart</p>
          )}

          {/* Emoji Statistics Section */}
          {emojiStats.length > 0 && (
            <div className={styles.emojiStatsSection}>
              <h3 className={styles.emojiStatsHeader}>Favorite Emoji</h3>
              <div className={styles.emojiGrid}>
                {emojiStats.slice(0, 8).map((stat, index) => (
                  <div key={index} className={styles.emojiCard}>
                    <div className={styles.emojiDisplay} data-tone={toneFor(stat.emoji)}>
                      {stat.emoji}
                    </div>
                    <div className={styles.emojiCount}>{stat.count}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Flushes Roll Up Section */}
      {!loading && !error && rollUpData && (
        <section className={styles.wrappedSection}>
          <h2 className={styles.wrappedHeader}>Flushes Roll Up {rollUpData.year}</h2>
          <p className={styles.wrappedSubtitle}>
            {rollUpData.year === new Date().getFullYear()
              ? `${rollUpData.year} so far on the decentralized toilet`
              : `${rollUpData.year} on the decentralized toilet`}
          </p>

          <div className={styles.wrappedGrid}>
            <div className={styles.wrappedCard}>
              <div className={styles.wrappedValue}>{rollUpData.totalFlushes}</div>
              <div className={styles.wrappedLabel}>Total Flushes</div>
            </div>

            <div className={styles.wrappedCard}>
              <div className={styles.wrappedValue}>{rollUpData.daysActive}</div>
              <div className={styles.wrappedLabel}>Days Active</div>
            </div>

            <div className={styles.wrappedCard}>
              <div className={styles.wrappedEmoji}>{rollUpData.topEmoji}</div>
              <div className={styles.wrappedLabel}>Top Emoji</div>
            </div>

            <div className={styles.wrappedCard}>
              <div className={styles.wrappedValue}>{rollUpData.mostFlushesInDay}</div>
              <div className={styles.wrappedLabel}>Most in a Day</div>
            </div>

            <div className={styles.wrappedCard}>
              <div className={styles.wrappedValue}>{rollUpData.activeStreak} days</div>
              <div className={styles.wrappedLabel}>Longest Streak</div>
            </div>

            <div className={styles.wrappedCard}>
              <div className={styles.wrappedValue}>{rollUpData.mostActiveMonth}</div>
              <div className={styles.wrappedLabel}>Top Month</div>
            </div>

            <div className={styles.wrappedCard}>
              <div className={styles.wrappedValue}>{rollUpData.avgStatusLength}/59</div>
              <div className={styles.wrappedLabel}>Avg. Characters</div>
            </div>

            <div className={styles.wrappedCard}>
              <div className={styles.wrappedValue}>{rollUpData.mostFrequentTime}</div>
              <div className={styles.wrappedLabel}>Peak Flush Hour</div>
              <div className={styles.wrappedFootnote}>your local time</div>
            </div>
          </div>

          <p className={styles.timezoneNote}>
            Peak Flush Hour comes from your device&rsquo;s clock. A flush records
            the instant it happened but not the timezone it happened in, so
            opening this page from another continent shifts the hour.
          </p>

          <button
            className={styles.shareWrappedButton}
            onClick={() => {
              const wrappedText = `My @flushes.app Roll Up ${rollUpData.year}:\n\n${rollUpData.totalFlushes} total flushes\n${rollUpData.daysActive} days active\nTop emoji: ${rollUpData.topEmoji}\nMost in one day: ${rollUpData.mostFlushesInDay}\nLongest streak: ${rollUpData.activeStreak} days\nMost active month: ${rollUpData.mostActiveMonth}\nAvg. characters: ${rollUpData.avgStatusLength}\nPeak time: ${rollUpData.mostFrequentTime} (local time)\n\nSee your stats at flushes.app! 🚽`;
              window.open(`https://bsky.app/intent/compose?text=${encodeURIComponent(wrappedText)}`, '_blank');
            }}
          >
            Share My Roll Up
          </button>
        </section>
      )}

      {showFeedSkeletons ? (
        <div className={styles.feedList} aria-busy="true">
          <span role="status" className={styles.visuallyHidden}>
            Loading flushes
          </span>
          {Array.from({ length: 5 }, (_, index) => (
            <FeedRowSkeleton key={index} />
          ))}
        </div>
      ) : entries.length > 0 ? (
        <div className={styles.feedList}>
          {visibleEntries.map((entry) => {
            const relativeTime = formatRelativeTime(entry.createdAt);
            const permalink = flushPermalink(entry.uri);

            return (
              <div
                key={entry.id}
                className={styles.feedItem}
              >
                <div className={styles.content}>
                  <div className={styles.contentLeft}>
                    <span className={styles.emoji} data-tone={toneFor(entry.uri)}>
                      {entry.emoji}
                    </span>
                    <span className={styles.author}>@{handle}</span>
                    <span className={styles.text}>
                      {entry.text ? (
                        handle && handle.endsWith('.is') ?
                          // For handles ending with .is, remove the "is" prefix if it exists
                          (sanitizeText(entry.text).toLowerCase().startsWith('is ') ?
                            (entry.text.length > 63 ? `${sanitizeText(entry.text.substring(3, 63))}...` : sanitizeText(entry.text.substring(3))) :
                            (entry.text.length > 60 ? `${sanitizeText(entry.text.substring(0, 60))}...` : sanitizeText(entry.text))
                          ) :
                          // For regular handles, display normal text
                          (entry.text.length > 60 ? `${sanitizeText(entry.text.substring(0, 60))}...` : sanitizeText(entry.text))
                      ) : (
                        handle && handle.endsWith('.is') ?
                          'flushing' : 'is flushing'
                      )}
                    </span>
                  </div>
                  <div className={styles.contentRight}>
                    {/* The timestamp is the row's way through to the flush's
                        own page. "3d ago" says nothing about where it goes, so
                        the link carries its destination in an aria-label; the
                        visible text is unchanged. */}
                    {permalink ? (
                      <Link
                        href={permalink}
                        className={`${styles.timestamp} ${styles.timestampLink}`}
                        aria-label={`Open this flush, posted ${relativeTime}`}
                      >
                        {relativeTime}
                      </Link>
                    ) : (
                      <span className={styles.timestamp}>{relativeTime}</span>
                    )}
                    {isOwnProfile() && isAuthenticated && (
                      <button
                        className={styles.editButton}
                        onClick={() => setEditingFlush(entry)}
                        aria-label="Edit flush"
                        title="Edit or delete this flush"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                          <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                        </svg>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {loading && (
            <p role="status" className={styles.feedStatus}>
              Still fetching older flushes&hellip;
            </p>
          )}

          {remainingCount > 0 && (
            <button
              type="button"
              className={styles.loadMoreButton}
              onClick={() => setVisibleCount((count) => count + FEED_PAGE_SIZE)}
            >
              Load more ({remainingCount} older {remainingCount === 1 ? 'flush' : 'flushes'})
            </button>
          )}
        </div>
      ) : !error ? (
        <div className={styles.emptyState}>
          <p>No flushes found for this user.</p>
        </div>
      ) : null}
    </div>
  );
}
