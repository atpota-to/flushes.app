'use client';

import {
  useCallback,
  useState,
  useEffect,
  useId,
  useMemo,
  useRef,
  type CSSProperties,
} from 'react';
import { useParams } from 'next/navigation';
import Image from 'next/image';
import Link from 'next/link';
import styles from './profile.module.css';
import { moderateText, sanitizeText } from '@/lib/content-filter';
import { formatRelativeTime } from '@/lib/time-utils';
import { useAuth } from '@/lib/auth-context';
import EditFlushModal from '@/components/EditFlushModal';
import EngagementDrawer from '@/components/EngagementDrawer';
import FlushSheet from '@/components/FlushSheet';
import { Skeleton, FeedRowSkeleton } from '@/components/Skeleton';
import StreakBadge from '@/components/StreakBadge';
import DonorBadge from '@/components/DonorBadge';
import ContributionGraph from '@/components/ContributionGraph';
import AchievementGrid from '@/components/AchievementGrid';
import DailyRhythm from '@/components/DailyRhythm';
import { useSoapTap } from '@/lib/useSoapTap';
import FlushBuddies from '@/components/FlushBuddies';
import { computeAchievements, isCustomFlushText } from '@/lib/achievements';
import {
  buildActivityChart,
  dayKey,
  monthKey,
  type ActivityBucket,
  type ActivityChart,
  type ChartGranularity,
} from '@/lib/activity-chart';
import { buildDayRhythm, type DayRhythm } from '@/lib/day-rhythm';
import { daysInGraphWindow } from '@/lib/contribution-graph';
import { isAllowedEmoji } from '@/lib/flush-emoji';
import { milestoneFor } from '@/lib/milestones';
import { stickerPlacementFor } from '@/lib/sticker-placement';
import { FLUSHING_NSID } from '@/lib/oauth/scopes';
import { toReactionEmoji, type ReactionEmoji } from '@/lib/reaction-emoji';
import { parseAtUri } from '@/lib/types/flush';
import type { FlushEntry } from '@/lib/types/flush';
import type {
  HydratedReaction,
  HydratedReply,
  InteractionCounts,
  StrongRef,
} from '@/lib/types/interactions';
import type { ProfileStats } from '@/lib/types/stats';
import { fetchJson, isAbortError, errorMessage } from '@/lib/fetch-json';
import { useDonors } from '@/lib/useDonors';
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
 *
 * ## They disagree by more than a few seconds, and the page has to say so
 *
 * The lag above is the benign case. The real one is that the firehose consumer
 * filling `flushing_records` is maintained **outside this repository**: nothing
 * here can fix it, and it both misses creates and fails to apply deletes, so
 * the mirror drifts from the repo permanently rather than transiently. Counted
 * on 2026-08-03, index total against the account's own repo:
 *
 *     xan.lol                 1041 vs 1043    -2
 *     zschamis.com             720 vs  719    +1
 *     dennis.plumbob.social    312 vs  301   +11
 *     dame.is                  120 vs  123    -3
 *     plumber.flushes.app       34 vs   44   -10
 *     alice.mosphere.at         22 vs   22     0
 *
 * It runs in both directions and reaches eleven, which is far too large to be
 * the indexing lag. So there is exactly one headline total on this page and it
 * is `totalCount` from the crawl — the repo is the user's own data and is the
 * only thing here that can be called correct.
 *
 * The index-derived aggregates stay, because there is no other way to compute
 * them: a contribution grid needs every day, a buddy needs everyone else's
 * timeline. What they must not do is present their count as though it were the
 * headline, so the block carries a one-line qualifier naming where its numbers
 * come from, and names both figures when they are far enough apart to be
 * noticed. See `indexNote` below.
 */

/**
 * Ceiling on the profile crawl. The loop had no cap at all, so a PDS that
 * returns a non-advancing cursor spins the tab forever, and an account with
 * thousands of flushes made the page do that many sequential round trips
 * before rendering anything.
 */
const MAX_PROFILE_RECORDS = 2000;

/**
 * Decode a path segment, tolerating one that is not validly encoded.
 *
 * `decodeURIComponent` throws on a stray `%`, and this value comes from the URL
 * bar. A segment that will not decode is not a handle anyone holds, so handing
 * the raw text onward lets the resolution fail with the app's own not-found
 * treatment rather than an uncaught URIError during render.
 */
function decodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * How many flushes the feed puts in the DOM at once. The page used to render
 * every record it had crawled — up to MAX_PROFILE_RECORDS nodes — in a single
 * pass; the rest are now behind "Load more".
 */
const FEED_PAGE_SIZE = 25;

/**
 * How many bars the activity chart draws before it tightens up.
 *
 * The bars are flex children with a minimum width, so past a certain count
 * they stop sharing the card and start overflowing it — 30 daily bars at the
 * card's normal 6px/4px will not fit a 360px phone. Everything above this
 * count gets the narrower geometry instead. The number itself is where a
 * monthly window stops looking sparse and a daily one starts looking crowded.
 */
const DENSE_CHART_BARS = 16;

/** Both batch routes cap at 25 uris. Their query shapes differ and nothing
 *  hides it: `/api/flush/interactions` wants `uri` REPEATED, `/api/flushes/
 *  ordinals` wants one comma-separated `uris`. Getting it the wrong way round
 *  is a 400. */
const BATCH_URIS = 25;

/** Rows arrive a crawl page at a time, so the queue is drained on a short timer
 *  rather than per render — otherwise a hundred-record account fires four
 *  batches for what one pass could ask about together. */
const BATCH_DELAY_MS = 300;

/**
 * How far the index may drift from the repo before the qualifier names both
 * numbers rather than merely naming its source.
 *
 * One percent. Of the six accounts measured above, it mutes the two that are
 * out by one or two in a thousand — which is indistinguishable from the
 * indexing lag and not worth a reader's attention — and speaks up for the three
 * that are out by 2.5% to 29%, which are not lag and would otherwise leave two
 * unexplained totals on one page.
 */
const INDEX_DRIFT_TOLERANCE = 0.01;

// Interface for emoji statistics
interface EmojiStat {
  emoji: string;
  count: number;
}

/** Anything off the wire can be absent, negative or NaN; a count cannot. */
function safeCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** Anything off the wire can be absent, negative or NaN; a depth cannot. */
function depthOf(reply: HydratedReply): number {
  const raw = reply.depth;
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

/**
 * One row's conversation: what the index returned, what this tab has written
 * that the index has not caught up with, and what it has deleted that the index
 * is still returning.
 *
 * Held per flush rather than per page because every open drawer on this page is
 * a separate thread, and a single "replies" array would have to be re-fetched
 * from scratch each time a different row was opened.
 */
interface ThreadState {
  fetched: HydratedReply[];
  own: HydratedReply[];
  removed: string[];
  loading: boolean;
}

const EMPTY_THREAD: ThreadState = { fetched: [], own: [], removed: [], loading: true };

/**
 * Put a reply written this session where the server would eventually put it.
 *
 * `/api/flush/replies` returns the thread in pre-order — every reply
 * immediately followed by its own subtree — and `ReplyThread` renders that
 * order as it stands. Appending a local reply would be correct for a top-level
 * one and wrong for a nested one, which would appear at the bottom of the
 * thread indented under a stranger. So it goes directly after its parent's
 * subtree: walk forward from the parent while the rows are deeper than it, and
 * insert at the first row that is not.
 *
 * The same rule as `FlushPageClient`'s copy, and deliberately a copy: that one
 * is a module-private function of a page component, and lifting it somewhere
 * shared is a change to a file this task does not own.
 */
function insertReply(list: readonly HydratedReply[], reply: HydratedReply): HydratedReply[] {
  const parentIndex = list.findIndex((row) => row.uri === reply.parentUri);
  if (parentIndex === -1) return [...list, reply];

  const parentDepth = depthOf(list[parentIndex]);
  let at = parentIndex + 1;
  while (at < list.length && depthOf(list[at]) > parentDepth) at += 1;

  return [...list.slice(0, at), reply, ...list.slice(at)];
}

/** The thread as it should appear: the index's copy, minus what this tab has
 *  deleted, plus what it has written that has not come back yet. */
/**
 * What a flush says, for the row and for the sheet that opens over it.
 *
 * Lifted out of the row's JSX unchanged when the sheet needed to restate the
 * same words: two copies of this would be two places for the ".is" case to be
 * fixed in. That case is the app's oldest joke — @dame.is is flushing reads
 * with the handle supplying the verb, so for those handles the stored "is " is
 * dropped rather than printed twice.
 */
function flushTextFor(entry: FlushEntry, handle: string | null): string {
  if (!entry.text) return handle && handle.endsWith('.is') ? 'flushing' : 'is flushing';
  const clean = sanitizeText(entry.text);
  if (handle && handle.endsWith('.is') && clean.toLowerCase().startsWith('is ')) {
    return entry.text.length > 63
      ? `${sanitizeText(entry.text.substring(3, 63))}...`
      : sanitizeText(entry.text.substring(3));
  }
  return entry.text.length > 60 ? `${sanitizeText(entry.text.substring(0, 60))}...` : clean;
}

function mergeThread(state: ThreadState): HydratedReply[] {
  const removed = new Set(state.removed);
  let merged = state.fetched.filter((reply) => !removed.has(reply.uri));
  for (const own of state.own) {
    if (removed.has(own.uri)) continue;
    if (merged.some((reply) => reply.uri === own.uri)) continue;
    merged = insertReply(merged, own);
  }
  return merged;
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

const formatMonthKey = (key: string, withYear = false) => {
  const [year, month] = key.split('-');
  const date = new Date(parseInt(year), parseInt(month) - 1);
  return date.toLocaleDateString(
    undefined,
    withYear ? { month: 'short', year: 'numeric' } : { month: 'short' },
  );
};

/**
 * `2026-08-04` as a date the reader recognises.
 *
 * Built from the parts rather than handed to `new Date(key)`, which reads a
 * bare `YYYY-MM-DD` as midnight *UTC* and formats it back as the 3rd for
 * everyone west of Greenwich — the same off-by-one-day the chart's keys are
 * local-time in order to avoid.
 */
const formatDayKey = (key: string) => {
  const [year, month, day] = key.split('-');
  const date = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
};

/** What one bar covers, for its tooltip: a day, a week, or a month. */
const formatBucket = (bucket: ActivityBucket, granularity: ChartGranularity) => {
  if (granularity === 'month') return formatMonthKey(bucket.key, true);
  if (granularity === 'week') return `Week of ${formatDayKey(bucket.key)}`;
  return formatDayKey(bucket.key);
};

/**
 * The pills under either end of the chart.
 *
 * They name the window rather than the end buckets, which is why the right-hand
 * one is the last bucket's *end*: a weekly window closes on the week containing
 * today, and labelling it with the Saturday that week runs to would print a
 * date in the future under a chart that stops at this morning.
 */
const chartRangeLabels = (chart: ActivityChart): [string, string] => {
  const first = chart.buckets[0];
  const last = chart.buckets[chart.buckets.length - 1];
  if (chart.granularity === 'month') {
    return [formatMonthKey(first.key, true), formatMonthKey(last.key, true)];
  }
  return [formatDayKey(first.key), formatDayKey(last.endKey)];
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
      const text = moderateText(record.value.text || '');
      if (text === null) return null;

      return {
        id: record.uri,
        uri: record.uri,
        cid: record.cid,
        authorDid: did,
        authorHandle: handle,
        text,
        emoji: record.value.emoji || '🚽',
        createdAt: record.value.createdAt,
      };
    })
    .filter((entry): entry is FlushEntry => entry !== null);

export default function ProfilePage() {
  // The stat tiles look pressable and are not. A Roll Up card is button-sized
  // and gets a full burst; the emoji strip's tiles are half that, so they get a
  // smaller one rather than being buried in their own bubbles.
  const soap = useSoapTap();
  const soapSmall = useSoapTap(4);
  const params = useParams();
  // `useParams` hands back the raw path segment, still percent-encoded. A
  // handle never contains a character that survives encoding, so this was
  // invisible until DIDs became a valid segment: `/profile/did%3Aplc%3A…`
  // arrived here as the literal `did%3Aplc%3A…`, which fails every
  // `startsWith('did:')` test below and printed encoded text in the header.
  // Browsers leave the colons alone when a person types the URL, so the two
  // forms of the same address behaved differently.
  const handle = decodeParam(params.handle as string);
  const { session, isAuthenticated } = useAuth();

  const activityHeadingId = useId();

  /**
   * Everybody marked as a fundraiser donor; see lib/useDonors.
   *
   * The header asks it one question about one DID. The rows below deliberately
   * do not ask it anything: every flush on this page is by the same person, so
   * a sticker per row would be the same sentence repeated down the column, and
   * the badge in the header has already said it once.
   */
  const donors = useDonors();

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
  const [chart, setChart] = useState<ActivityChart | null>(null);
  /**
   * The dial beside the identity: this account's flushes by hour of the day.
   *
   * Held as the built object rather than as the raw hours, so the page never
   * has to hand the component a shape it might have to guess at, and computed
   * from the crawl in the reader's own timezone — see lib/day-rhythm for why
   * not from the index's `hourHistogram`, which is UTC and is the achievements'
   * to read. Lazily initialised: `buildDayRhythm([])` is cheap, but not on
   * every render of a page that re-renders once per hundred crawled records.
   */
  const [rhythm, setRhythm] = useState<DayRhythm>(() => buildDayRhythm([]));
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
    // One list on this surface, so the state setter's own functional form is
    // the whole of the update.
    updateEntries: setEntries,
    session,
    // This surface shows its own total, so it has to follow the deletion.
    onDeleted: () => setTotalCount((n) => Math.max(0, n - 1)),
  });
  // Match Bluesky's API response format
  interface ProfileData {
    did: string;
    handle: string;
    displayName?: string;
    /**
     * `app.bsky.actor.profile`'s pronouns field, free-form text capped at 20
     * graphemes by the lexicon. Optional twice over: most accounts have not
     * set one, and an AppView older than the field would not return it at
     * all — so it is only ever rendered when it is actually there, never as
     * an empty slot.
     */
    pronouns?: string;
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

  /* ---------------------------------------------------------------------
   * The interaction layer
   *
   * Same shape as the home feed's: two batched requests per page of rows, one
   * read of the viewer's own reactions per session, and nothing at all per row.
   * A request inside the row map is what took /api/bluesky/stats to ~1,500
   * outbound calls a page view before the audit, and it is exactly what the two
   * batch routes exist to prevent.
   *
   * The threads are the exception, and deliberately so: a reply thread is only
   * fetched when its drawer is opened, which on a profile listing 25 rows is
   * one request instead of 25 for a panel nobody has looked at.
   * ------------------------------------------------------------------ */

  const [counts, setCounts] = useState<Record<string, InteractionCounts>>({});
  const [ordinals, setOrdinals] = useState<Record<string, number>>({});
  const [myReactions, setMyReactions] = useState<
    Record<string, { uri: string; emoji: string }>
  >({});
  /** Flush uri -> why the last reaction attempt on that row failed. Per row, so
   *  one refusal does not put an error under every flush on the page. */
  const [reactionErrors, setReactionErrors] = useState<Record<string, string>>({});
  /**
   * Flush uri -> what the viewer's own writes have added to it since the index
   * was asked, held apart from `counts` rather than folded into it. The home
   * feed carries the same pair for the same reason.
   *
   * `counts` is Constellation's answer and has to stay Constellation's answer
   * while a drawer is open on the row: `ReactionBar` applies the viewer's own
   * reaction as a signed delta on top of the total it is handed, so a +1 written
   * into `counts` in the same commit that tells the bar the viewer has reacted
   * is counted twice, once by each of them. The at-rest line beside the
   * timestamp has no such component behind it, which is what this is for, and
   * `settleReactionDelta` folds it in when the row closes.
   */
  const [reactionDelta, setReactionDelta] = useState<Record<string, number>>({});
  const [threads, setThreads] = useState<Record<string, ThreadState>>({});
  const [reactors, setReactors] = useState<Record<string, HydratedReaction[]>>({});

  /**
   * Which row's drawer is open, and which rows still have one in the DOM.
   *
   * Two pieces of state rather than one because the drawer animates shut. The
   * open row is the only one expanded; a row that has been opened keeps its
   * (collapsed) drawer mounted, because unmounting the contents in the same
   * commit that starts the collapse leaves the grid track with nothing to
   * shrink and the panel vanishes instead of closing.
   */
  const [openUri, setOpenUri] = useState<string | null>(null);
  /**
   * The flush the sheet is showing.
   *
   * Set on open and never cleared: the sheet animates out over a couple of
   * hundred milliseconds, and a panel that emptied on the frame the reader
   * tapped Close would flash blank on the way down. `openUri` is what says
   * whether it is up; this is only what is in it.
   */
  const [sheetUri, setSheetUri] = useState<string | null>(null);

  /** Base for the `id`/`aria-controls` pair on every row. */
  const rowIdBase = useId();

  /**
   * The clock the contribution grid is anchored to, read once per mount.
   *
   * Both the trim below and the grid itself need "today", and they must be the
   * same day or the trim will cut the day the grid is about to draw at its left
   * edge. Reading `new Date()` twice is normally the same answer; across UTC
   * midnight on a page that has been open a while, it is not.
   */
  const [graphToday] = useState(() => new Date());

  // URIs already sent to the batch routes, so a re-render never re-asks.
  const askedFor = useRef<Set<string>>(new Set());
  // URIs whose thread has been fetched, so re-opening a drawer does not re-ask.
  const askedThreads = useRef<Set<string>>(new Set());
  const askQueue = useRef<string[]>([]);
  const askTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // One controller for every batch request this mount makes, so leaving the
  // page cancels whatever is still in flight.
  const batchAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    batchAbort.current = controller;
    return () => {
      controller.abort();
      if (askTimer.current !== null) {
        clearTimeout(askTimer.current);
        askTimer.current = null;
      }
    };
  }, []);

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
        // `days` comes back over a 371-day window; the grid draws 365 and always
        // has, so six days of it used to be fetched and dropped without anyone
        // saying so — ten flushes on the account this was measured against. The
        // array is cut to the graph's own window here, at the seam, so the two
        // are talking about the same year and no later reader can total a
        // window nothing on the page is drawing. `GRAPH_RANGE_DAYS` has the
        // arithmetic and the SQL change that would make this line unnecessary.
        setProfileStats({
          ...stats,
          days: daysInGraphWindow(Array.isArray(stats.days) ? stats.days : [], graphToday),
        });
      } catch (err) {
        if (isAbortError(err)) return;
        console.error('Error fetching profile stats:', err);
        setStatsFailed(true);
      }
    };

    void load();
    return () => controller.abort();
    // `graphToday` is a mount-time constant held in state — listing it changes
    // nothing about when this runs, and it keeps the rule quiet.
  }, [did, graphToday]);

  /**
   * One page of rows, two requests.
   *
   * The query strings are different shapes and there is no wrapper hiding it —
   * see `BATCH_URIS`. They also fail differently: the interactions route is
   * contracted never to 5xx (an unreadable index still answers 200 with
   * `indexAvailable: false`), whereas ordinals talks to our own database and a
   * failure there really is a 500. `fetchJson` throws on any non-2xx, so both
   * land in the same catch; neither is worth a banner, because a missing
   * sticker or a missing count is a row that simply says less.
   */
  const loadBatch = useCallback(async (uris: string[]) => {
    const signal = batchAbort.current?.signal;

    const countParams = new URLSearchParams();
    for (const uri of uris) countParams.append('uri', uri);

    const ordinalParams = new URLSearchParams();
    ordinalParams.set('uris', uris.join(','));

    await Promise.all([
      fetchJson<{ interactions?: Record<string, InteractionCounts> }>(
        `/api/flush/interactions?${countParams.toString()}`,
        { signal },
      )
        .then((data) => {
          // A URI absent from the map is "we could not ask about that one", not
          // zero, so absent keys are left absent and the row renders no number
          // rather than a confident nought.
          if (!data.interactions) return;
          setCounts((current) => ({ ...current, ...data.interactions }));
        })
        .catch((err) => {
          if (isAbortError(err)) return;
          console.error('Failed to load interaction counts:', err);
        }),

      fetchJson<{ ordinals?: Record<string, number> }>(
        `/api/flushes/ordinals?${ordinalParams.toString()}`,
        { signal },
      )
        .then((data) => {
          if (!data.ordinals) return;
          setOrdinals((current) => ({ ...current, ...data.ordinals }));
        })
        .catch((err) => {
          if (isAbortError(err)) return;
          console.error('Failed to load flush ordinals:', err);
        }),
    ]);
  }, []);

  const drainAskQueue = useCallback(() => {
    askTimer.current = null;
    const queued = askQueue.current;
    askQueue.current = [];
    for (let start = 0; start < queued.length; start += BATCH_URIS) {
      void loadBatch(queued.slice(start, start + BATCH_URIS));
    }
  }, [loadBatch]);

  /**
   * What the viewer has already reacted to, read from their own PDS.
   *
   * Not from Constellation: the backlink index lags the firehose by seconds, so
   * straight after reacting it still reports nothing and the button would
   * flicker back to unpressed. The user's own repo is authoritative and
   * immediate. One call per session, not one per row — and note this is the
   * *viewer's* repo, which on someone else's profile is a different account
   * from the one the page is about.
   */
  useEffect(() => {
    if (!session) {
      // Functional form so React can bail out: signing out has to clear both,
      // but a signed-out first render must not schedule a second one to replace
      // an empty object with another empty object.
      setMyReactions((current) => (Object.keys(current).length === 0 ? current : {}));
      setReactionErrors((current) => (Object.keys(current).length === 0 ? current : {}));
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const { listMyReactions } = await import('@/lib/api-client');
        const mine = await listMyReactions(session);
        if (cancelled) return;

        const newest = new Map<string, { uri: string; emoji: string; createdAt: string }>();
        for (const reaction of mine) {
          // Nothing stops a repo holding two reactions to the same flush, and
          // listRecords is not ordered by anything useful here, so the most
          // recent wins rather than whichever page it arrived on.
          const held = newest.get(reaction.subjectUri);
          if (held && held.createdAt >= reaction.createdAt) continue;
          newest.set(reaction.subjectUri, {
            uri: reaction.uri,
            emoji: reaction.emoji,
            createdAt: reaction.createdAt,
          });
        }

        const next: Record<string, { uri: string; emoji: string }> = {};
        for (const [subjectUri, reaction] of newest) {
          next[subjectUri] = { uri: reaction.uri, emoji: reaction.emoji };
        }
        setMyReactions(next);
      } catch (err) {
        // Signed in but unreadable: the bars render as "not reacted", which is
        // recoverable — reacting again just writes another record.
        console.error('Failed to read your existing reactions:', err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [session]);

  const setReactionError = (uri: string, message: string | null) => {
    setReactionErrors((current) => {
      if (message === null) {
        if (!(uri in current)) return current;
        const next = { ...current };
        delete next[uri];
        return next;
      }
      return { ...current, [uri]: message };
    });
  };

  /**
   * Record one of the viewer's own reactions against a row.
   *
   * +1 for a reaction on a row that had none of theirs, -1 for taking one back,
   * and nothing at all for a swap — the record is replaced, so the total does
   * not move. See `reactionDelta` for why this is not written straight into
   * `counts`.
   */
  const nudgeReactionCount = (uri: string, delta: number) => {
    if (delta === 0) return;
    setReactionDelta((current) => ({ ...current, [uri]: (current[uri] ?? 0) + delta }));
  };

  /**
   * Fold a row's pending delta into its count when the row is closed.
   *
   * Only where a count already exists. An absent key means the batch route could
   * not answer for that flush, and writing one now would turn "we do not know"
   * into a confident number that happens to be 1 — the at-rest line stays silent
   * on those rows for the same reason, so the delta is simply dropped.
   *
   * The bar is still mounted at that point on this page, and the fold is safe
   * anyway: it reads a total that has moved past the one it recorded as the
   * index catching up, and stands its own delta down rather than adding to it.
   */
  const settleReactionDelta = useCallback(
    (uri: string) => {
      const delta = reactionDelta[uri];
      if (!delta) return;

      setCounts((current) => {
        const row = current[uri];
        if (!row) return current;
        return {
          ...current,
          [uri]: { ...row, reactions: Math.max(0, safeCount(row.reactions) + delta) },
        };
      });
      setReactionDelta((current) => {
        if (!(uri in current)) return current;
        const next = { ...current };
        delete next[uri];
        return next;
      });
    },
    [reactionDelta],
  );

  /**
   * React to a flush, or swap the reaction already on it.
   *
   * Committed after the write rather than before it, exactly as the home feed
   * does: `ReactionBar` holds the button inert for the round trip, so the
   * feedback is immediate either way, and an optimistic flip that had to be
   * reverted would tell the bar the count moved twice.
   */
  const handleReact = async (entry: FlushEntry, emoji: ReactionEmoji) => {
    if (!session) return;
    const previous = myReactions[entry.uri] ?? null;
    setReactionError(entry.uri, null);

    try {
      const { createReaction, deleteReaction } = await import('@/lib/api-client');
      const created = await createReaction(session, {
        subject: { uri: entry.uri, cid: entry.cid },
        emoji,
      });
      setMyReactions((current) => ({
        ...current,
        [entry.uri]: { uri: created.uri, emoji },
      }));
      // Only a first reaction moves the total; swapping one glyph for another
      // replaces the record.
      if (!previous) nudgeReactionCount(entry.uri, 1);

      // Changing your mind: the new record is already the one on screen, so the
      // old one is cleaned up afterwards and a failure to remove it costs an
      // extra count rather than the reaction the user just asked for.
      if (previous && previous.uri !== created.uri) {
        try {
          await deleteReaction(session, previous.uri);
        } catch (err) {
          console.error('Failed to remove the reaction being replaced:', err);
        }
      }
    } catch (err) {
      console.error('Failed to react:', err);
      // The message may be SCOPE_UPGRADE_REQUIRED, which the drawer turns into
      // the sign-out-and-back-in notice, so it is passed straight through.
      setReactionError(entry.uri, errorMessage(err));
    }
  };

  const handleUnreact = async (entry: FlushEntry) => {
    if (!session) return;
    const existing = myReactions[entry.uri];
    if (!existing) return;
    setReactionError(entry.uri, null);

    try {
      const { deleteReaction } = await import('@/lib/api-client');
      await deleteReaction(session, existing.uri);
      setMyReactions((current) => {
        const next = { ...current };
        delete next[entry.uri];
        return next;
      });
      nudgeReactionCount(entry.uri, -1);
    } catch (err) {
      console.error('Failed to remove reaction:', err);
      setReactionError(entry.uri, errorMessage(err));
    }
  };

  /**
   * The thread and the reactor list for one row, fetched when its drawer opens.
   *
   * `/api/flush/reactions` is the only source of who reacted — the batch route
   * counts, it does not name — and it is a hydration per reaction against each
   * author's PDS, which is precisely the cost a feed row must not pay and a
   * deliberately-opened panel can.
   */
  const loadThread = useCallback(async (uri: string) => {
    const signal = batchAbort.current?.signal;

    setThreads((current) =>
      current[uri] ? current : { ...current, [uri]: { ...EMPTY_THREAD } },
    );

    const [replyData, reactionData] = await Promise.all([
      fetchJson<{ replies?: HydratedReply[] }>(
        `/api/flush/replies?uri=${encodeURIComponent(uri)}`,
        { signal },
      ).catch((err: unknown) => {
        if (!isAbortError(err)) console.error('Failed to load replies:', err);
        return null;
      }),
      fetchJson<{ reactions?: HydratedReaction[]; byEmoji?: { emoji: string; count: number }[] }>(
        `/api/flush/reactions?uri=${encodeURIComponent(uri)}`,
        { signal },
      ).catch((err: unknown) => {
        if (!isAbortError(err)) console.error('Failed to load reactions:', err);
        return null;
      }),
    ]);

    if (signal?.aborted) return;

    if (reactionData && Array.isArray(reactionData.reactions)) {
      setReactors((current) => ({ ...current, [uri]: reactionData.reactions ?? [] }));
    }

    // `byEmoji` is the one thing the batch route does not return — it counts,
    // it does not break the total down — and full-mode `ReactionBar` puts a
    // tally under each of the eight wells. Merged into the row's counts rather
    // than passed separately so the bar has one source for every number it
    // shows. The aggregate fields are left alone: this route's `total` is
    // reaction records, and `reactors` (distinct DIDs) it does not know at all.
    if (reactionData && Array.isArray(reactionData.byEmoji)) {
      const byEmoji = reactionData.byEmoji;
      setCounts((current) => {
        const held = current[uri];
        if (!held) return current;
        return { ...current, [uri]: { ...held, byEmoji } };
      });
    }

    setThreads((current) => {
      const held = current[uri] ?? EMPTY_THREAD;
      // Stored exactly as the route ordered it — pre-order depth-first, siblings
      // oldest first, orphans last. Re-sorting here by `createdAt` or by `depth`
      // would flatten the thread and detach every nested reply from its parent.
      const fetched = replyData && Array.isArray(replyData.replies) ? replyData.replies : held.fetched;
      const known = new Set(fetched.map((reply) => reply.uri));
      return {
        ...current,
        [uri]: {
          fetched,
          // Anything of ours the index has caught up with stops being held
          // locally, so the merge has less to do and the two copies cannot
          // diverge. Same for a deletion it has stopped returning.
          own: held.own.filter((reply) => !known.has(reply.uri)),
          removed: held.removed.filter((removed) => known.has(removed)),
          loading: false,
        },
      };
    });
  }, []);

  /**
   * Open a row's drawer, or close it. Only one is ever open: opening a second
   * closes the first, so the page never becomes a column of expanded panels
   * with the flush list lost between them.
   */
  const toggleDrawer = useCallback(
    (uri: string) => {
      // Whichever row is being left — this one closing, or the one this one
      // displaces — hands its pending delta to the count. On the way out rather
      // than at the write: while its bar is showing the same delta the two would
      // add up to one reaction too many.
      if (openUri !== null) settleReactionDelta(openUri);

      setOpenUri((current) => (current === uri ? null : uri));
      setSheetUri(uri);
      // Guarded by a ref rather than by looking at `threads`, so the fetch is
      // fired from the event handler and not from inside a state updater —
      // React may run an updater twice, and this one would send the request
      // twice with it. Closing and re-opening a row does not re-fetch: the
      // thread is already there and a reply or a deletion refreshes it itself.
      if (!askedThreads.current.has(uri)) {
        askedThreads.current.add(uri);
        void loadThread(uri);
      }
    },
    [loadThread, openUri, settleReactionDelta],
  );

  /**
   * Keep the at-rest count honest about a reply this tab just wrote.
   *
   * Straight into `counts`, unlike a reaction: nothing downstream applies a
   * delta of its own to this number, so there is no second copy to disagree
   * with. Only where a count already exists, for the same reason as everywhere
   * else here — an absent key is "we could not ask", not zero.
   */
  const nudgeReplyCount = useCallback((uri: string, delta: number) => {
    setCounts((current) => {
      const row = current[uri];
      if (!row) return current;
      return {
        ...current,
        [uri]: { ...row, replies: Math.max(0, safeCount(row.replies) + delta) },
      };
    });
  }, []);

  /**
   * Post a reply, and show it immediately.
   *
   * Genuinely optimistic, unlike the reaction path above, because nothing here
   * derives a number from the index: the row is additive and a reply that
   * failed to send is simply never added. It rethrows on failure so
   * `ReplyThread` can keep the draft in the box and explain.
   */
  const handleReply = useCallback(
    async (subject: StrongRef, text: string, emoji: string | undefined, parent: StrongRef) => {
      if (!session) throw new Error('Sign in to reply.');

      const { createReply } = await import('@/lib/api-client');
      const created = await createReply(session, { text, emoji, root: subject, parent });

      const thread = mergeThread(threads[subject.uri] ?? EMPTY_THREAD);
      const parentRow = thread.find((reply) => reply.uri === parent.uri) ?? null;
      const depth = parent.uri === subject.uri ? 0 : parentRow ? depthOf(parentRow) + 1 : 0;

      setThreads((current) => {
        const held = current[subject.uri] ?? EMPTY_THREAD;
        return {
          ...current,
          [subject.uri]: {
            ...held,
            own: [
              ...held.own,
              {
                uri: created.uri,
                cid: created.cid,
                authorDid: session.sub,
                // Left null rather than resolved: the "You" badge beside it
                // already covers the label, and the fetched copy arrives with
                // the verified handle once indexed.
                authorHandle: null,
                // Trimmed and sanitised, which is what `createReply` wrote and
                // what the replies route will hand back — so the text does not
                // change under the reader when the server's copy replaces this.
                text: sanitizeText(text.trim()),
                ...(emoji ? { emoji: toReactionEmoji(emoji) } : {}),
                rootUri: subject.uri,
                parentUri: parent.uri,
                createdAt: new Date().toISOString(),
                depth,
              },
            ],
          },
        };
      });

      nudgeReplyCount(subject.uri, 1);
      void loadThread(subject.uri);
    },
    [session, threads, loadThread, nudgeReplyCount],
  );

  const handleDeleteReply = useCallback(
    async (subjectUri: string, replyUri: string) => {
      if (!session) throw new Error('Sign in to delete your reply.');

      const { deleteReply } = await import('@/lib/api-client');
      await deleteReply(session, replyUri);

      // Held rather than merely dropped: the index will keep returning this
      // reply for a few seconds, and without the suppression the next fetch
      // would put it back.
      setThreads((current) => {
        const held = current[subjectUri] ?? EMPTY_THREAD;
        return {
          ...current,
          [subjectUri]: {
            ...held,
            own: held.own.filter((reply) => reply.uri !== replyUri),
            removed: held.removed.includes(replyUri)
              ? held.removed
              : [...held.removed, replyUri],
          },
        };
      });

      nudgeReplyCount(subjectUri, -1);
      void loadThread(subjectUri);
    },
    [session, loadThread, nudgeReplyCount],
  );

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
      setChart(null);
      setRhythm(buildDayRhythm([]));
      setEmojiStats([]);
      setFlushesPerDay(0);
      // Clearing the DID is what retires the previous profile's stats: the
      // effect above is keyed on it, so the index block drops back to its
      // loading state instead of leaving one account's streak under another
      // account's name.
      setDid(null);
      setProfileStats(null);
      setStatsFailed(false);
      // The interaction layer is keyed by flush uri, and no uri survives a
      // handle change — but `askedFor` would, and a row this page has already
      // asked about is never asked about again, so leaving it populated is the
      // one piece of this that would silently break on the second profile.
      askedFor.current = new Set();
      askedThreads.current = new Set();
      askQueue.current = [];
      setCounts({});
      setReactionDelta({});
      setOrdinals({});
      setThreads({});
      setReactors({});
      setReactionErrors({});
      setOpenUri(null);
      setSheetUri(null);

      // Step 1: Resolve handle to DID.
      //
      // Skipped when the URL segment is already a DID. `resolveHandle` rejects
      // one outright — `Invalid handle (got "did:plc:…")` — so every
      // `/profile/did:…` URL used to fail here and render that message, even
      // though the title and header below are both written to expect the form.
      // It is the only way to reach an account whose handle does not currently
      // resolve, which is exactly the self-hosted case the PDS lookup below was
      // fixed for.
      let did: string;
      if (handle.startsWith('did:')) {
        did = handle;
      } else {
        console.log(`Resolving handle ${handle} to DID...`);
        const resolveData = await fetchJson<{ did: string }>(
          `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`,
          { signal },
        );
        did = resolveData.did;
        console.log(`Resolved handle ${handle} to DID: ${did}`);
      }
      // Published as state as well as used locally: it is what the index-side
      // effect above waits on, and it is available here long before the crawl
      // has finished paging, so the two requests overlap.
      setDid(did);

      // Step 2: Get PDS endpoint.
      //
      // Through our own origin rather than straight to plc.directory, which is
      // where this used to go. plc.directory serves did:plc only, so every
      // self-hosted did:web account threw here and lost the crawl, the roll-up,
      // the chart and the emoji stats along with it — all four live inside this
      // one try block. `/api/bluesky/pds` reads the standard DID document for
      // either method and applies the outbound address rules that a
      // caller-supplied `did:web:` host needs.
      const { endpoint: serviceEndpoint } = await fetchJson<{ endpoint: string }>(
        `/api/bluesky/pds?did=${encodeURIComponent(did)}`,
        { signal },
      );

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

      // The dial in the header. Built from every dated flush rather than from
      // the roll-up's year, because it is a picture of the account's habits and
      // not of one calendar year — and unconditionally, since an account with
      // nothing to plot gets a dial that says so rather than a stale one from
      // the profile before it.
      setRhythm(buildDayRhythm(datedEntries.map(({ date }) => date)));

      // Calculate statistics and chart data
      if (datedEntries.length > 0) {
        // Calculate actual active days count (days with at least one flush)
        const dateSet = new Set<string>();
        datedEntries.forEach(({ date }) => dateSet.add(dayKey(date)));

        // Calculate true average: total flushes divided by number of active days
        const activeDaysCount = Math.max(1, dateSet.size);
        const perDay = parseFloat((datedEntries.length / activeDaysCount).toFixed(1));
        setFlushesPerDay(perDay);

        // The window, and the size of the bars filling it, both come from
        // lib/activity-chart: months once there is a year of history, weeks or
        // days before that, and never less than the last thirty days. It used
        // to be months unconditionally, which drew an account's first week as a
        // single bar the width of the card.
        setChart(buildActivityChart(datedEntries.map(({ date }) => date), new Date()));
      } else {
        setFlushesPerDay(0);
        setChart(null);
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

  // A chart whose busiest bucket is 0 is a zero-filled window with nothing in
  // it — every bar empty, which renders as a silent blank box. Narrowed to null
  // here so the card can say so in words instead.
  const activityChart = chart !== null && chart.max > 0 ? chart : null;
  const chartRange = activityChart ? chartRangeLabels(activityChart) : null;

  // Memoised because the batch effect below depends on it: a fresh array every
  // render would re-run that effect on every render, including the ones the
  // crawl fires once per hundred records.
  const visibleEntries = useMemo(
    () => entries.slice(0, visibleCount),
    [entries, visibleCount],
  );

  /** The flush behind the sheet, resolved from the same list the rows come from. */
  const sheetEntry = sheetUri ? entries.find((entry) => entry.uri === sheetUri) ?? null : null;
  const remainingCount = entries.length - visibleEntries.length;
  // Nothing to show yet: skeletons stand in for the rows that are coming.
  const showFeedSkeletons = loading && entries.length === 0;

  // Queue anything on screen we have not asked the two batch routes about yet.
  useEffect(() => {
    const fresh: string[] = [];
    for (const entry of visibleEntries) {
      if (askedFor.current.has(entry.uri)) continue;
      const parsed = parseAtUri(entry.uri);
      if (!parsed || parsed.collection !== FLUSHING_NSID) continue;
      askedFor.current.add(entry.uri);
      fresh.push(entry.uri);
    }
    askQueue.current.push(...fresh);

    // Armed from the queue's length rather than from `fresh`, so a run that
    // adds nothing new still re-arms a timer that was cancelled out from under
    // it. Strict Mode does exactly that on mount — it tears the controller
    // effect down and builds it again, and its cleanup clears this timer — and
    // without the re-arm the first page's counts would never be asked for in
    // development.
    if (askQueue.current.length > 0 && askTimer.current === null) {
      askTimer.current = setTimeout(drainAskQueue, BATCH_DELAY_MS);
    }
  }, [visibleEntries, drainAskQueue]);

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

  /**
   * The one thing the badges cannot get from the index.
   *
   * No column in `get_flusher_profile_stats` carries the text of a flush, and
   * this page is already holding the records themselves — which is the better
   * source anyway, since the crawl is the author's own repo and this page has
   * measured the index drifting from it in both directions. `entries` is the
   * whole crawl rather than the paged `visibleEntries`, because "how many
   * flushes did they write something on" is a question about the history and
   * not about what is currently on screen.
   */
  const authoredText = useMemo(
    () => ({
      custom: entries.reduce(
        (count, entry) => count + (isCustomFlushText(entry?.text) ? 1 : 0),
        0,
      ),
      counted: entries.length,
    }),
    [entries],
  );

  // Recomputed when the stats change or the crawl advances. Forty-nine badges
  // over six arrays plus one pass over at most MAX_PROFILE_RECORDS entries is
  // cheap; the memo is what keeps it off the renders that change neither.
  const achievements = useMemo(
    () => (profileStats ? computeAchievements(profileStats, undefined, authoredText) : []),
    [profileStats, authoredText],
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

  /**
   * The qualifier over the index block, and it now appears only when it has
   * something to say.
   *
   * It used to be unconditional — "Counted from the flushes.app index." stood
   * over this section on every profile, every visit. That is a true sentence
   * about the plumbing and a reader has no use for it: the numbers below are
   * the same numbers whether or not they know which side of the site counted
   * them, and a permanent line of provenance over a streak badge reads as a
   * disclaimer on something nobody doubted.
   *
   * What is worth saying is when the two sides disagree, because then the
   * figure here and the total a screen above it visibly differ and the reader
   * can see it. That line stays, still as plain prose in the section's own
   * voice rather than a warning: the drift is a fact about how the site is
   * plumbed, not a fault anybody can act on.
   *
   * Only compared once the crawl has finished. `totalCount` climbs a page at a
   * time while it runs, so comparing mid-crawl would show every account a large
   * drift that shrinks to nothing as the pages land.
   */
  const indexTotal = profileStats ? safeCount(profileStats.totalCount) : null;
  const showIndexDrift =
    !loading &&
    indexTotal !== null &&
    Math.abs(indexTotal - totalCount) > Math.max(1, totalCount * INDEX_DRIFT_TOLERANCE);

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
              // --r-pill, not the old --radius-full alias. The size is the
              // module's own --avatar-size, inherited from .identity, so the
              // placeholder is exactly the disc that replaces it at every
              // breakpoint — 64px on the ground, 96px in the tile — and nothing
              // reflows when the profile lands.
              <Skeleton
                width="var(--avatar-size)"
                height="var(--avatar-size)"
                radius="var(--r-pill)"
              />
            ) : profileData?.avatar ? (
              // 96 is the largest --avatar-size any breakpoint asks for, and it
              // is the source size rather than the rendered one: .avatar sizes
              // the element, this sizes what next/image fetches. Asking for the
              // largest means the 64px case is a downscale rather than a blur,
              // and the 2x srcset Next derives from it covers a retina screen at
              // either size.
              <Image
                className={styles.avatar}
                src={profileData.avatar}
                alt=""
                width={96}
                height={96}
              />
            ) : (
              <span className={styles.avatarFallback} aria-hidden="true">
                {avatarInitial}
              </span>
            )}

            <div className={styles.identityText}>
              <h1 className={`${styles.profileTitle} font-bold`}>{profileTitle}</h1>
              {/* The handle and the pronouns share a row rather than stacking.
                  Both are subordinate to the name, and either one can be
                  absent: without a display name the heading is already the
                  handle and the line below it would repeat it, and most
                  accounts set no pronouns at all. A flex row with a gap
                  collapses cleanly in all four combinations, where two
                  separately-conditional <p>s would leave a stray margin. */}
              {(profileData?.displayName || profileData?.pronouns) && (
                <div className={styles.identityMeta}>
                  {profileData?.displayName && (
                    <p className={`${styles.profileHandle} font-medium`}>@{profileData.handle}</p>
                  )}
                  {profileData?.pronouns && (
                    // Announced with its own label: sighted readers infer what
                    // "they/them" next to a handle means from its position,
                    // and a screen reader gets nothing from position.
                    <p className={`${styles.pronouns} font-medium`}>
                      <span className={styles.visuallyHidden}>Pronouns: </span>
                      {profileData.pronouns}
                    </p>
                  )}
                </div>
              )}
              {/* Only once the DID is resolved, which is what the record names
                  — a badge keyed to the handle in the URL would follow the name
                  rather than the person. Absent while the set is still loading
                  and absent if it never arrives: saying nothing about somebody
                  is the right answer to "we could not ask". */}
              {did && donors.dids.has(did) && (
                // The badge is a white pill with a white halo, which is exactly
                // right on the page ground and invisible on the tile the header
                // becomes at 768; the class is what re-fills it there.
                <DonorBadge className={styles.donorBadge} />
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

          {/* Last, under the bio, at every width. It reads as the footer of the
              card — where to go to see this person somewhere that is not here —
              and a footer belongs at the bottom. */}
          <div className={styles.externalLinks}>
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

        {/* The identity tile's companion, and the second half of the header row
            at 1080. Not rendered when the crawl failed: it would have nothing
            to draw and would say "no flushes to plot yet" about somebody whose
            flushes we simply could not read. The tile beside it spans the whole
            row on its own when that happens — see .profileInfo:only-child. */}
        {!error && (
          <DailyRhythm rhythm={rhythm} loading={loading} className={styles.rhythm} />
        )}
      </div>

      {error && <div className={styles.error}>{error}</div>}

      {/* The index side of the page. Everything below this block is the PDS
          crawl; see the note at the top of the file for which owns what. */}
      {!statsUnavailable && (
        <div className={styles.insights}>
          {showIndexDrift && indexTotal !== null && (
            <p className={styles.indexNote}>
              {`Counted from the flushes.app index, which has ${indexTotal.toLocaleString(
                'en-US',
              )} flushes for this account against ${totalCount.toLocaleString(
                'en-US',
              )} in their Atmosphere account.`}
            </p>
          )}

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
                  a second copy of that layout with nowhere to send it.
                  `today` is passed rather than left to the component's own
                  fallback so that the array it draws and the window it was
                  trimmed to are anchored to the same day. */}
              <ContributionGraph
                days={profileStats?.days ?? []}
                today={graphToday}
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
          {/* The page's one headline total, and it is the crawl's — the count of
              records actually in this account's repository. The index disagrees
              with it by up to eleven; the note at the top of this file has the
              measurements and why the repo wins. Nothing else on the page states
              an all-time total, and nothing else should. */}
          <p className={styles.statDetails}>
            {totalCount} total {totalCount === 1 ? 'flush' : 'flushes'}
            {flushesPerDay > 0 && `, averaging ${flushesPerDay} ${flushesPerDay === 1 ? 'flush' : 'flushes'} per active day`}
          </p>

          {activityChart && chartRange ? (
            <>
              {/* One image rather than a row of unlabelled boxes: the bars are
                  divs carrying a pointer-only `title`, so without this the
                  whole chart is silent, and what one bar covers now depends on
                  how much history the account has. */}
              <div
                className={
                  activityChart.buckets.length > DENSE_CHART_BARS
                    ? `${styles.chartContainer} ${styles.chartDense}`
                    : styles.chartContainer
                }
                role="img"
                aria-label={
                  `Flushes per ${activityChart.granularity}, ` +
                  `${chartRange[0]} to ${chartRange[1]}. ` +
                  `Busiest ${activityChart.granularity}: ${activityChart.max} ` +
                  `${activityChart.max === 1 ? 'flush' : 'flushes'}.`
                }
              >
                {activityChart.buckets.map((bucket) => {
                  // A share of the tallest bar, with a floor in pixels. At day
                  // granularity a single flush next to a busy day's dozen is
                  // under 9% of the plot, and a bar that short is
                  // indistinguishable from a day with nothing in it. An empty
                  // bucket still draws nothing at all rather than a stub that
                  // could be misread as one flush.
                  const height =
                    bucket.count === 0
                      ? '0'
                      : `max(4px, ${Math.min(100, (bucket.count / activityChart.max) * 100)}%)`;

                  return (
                    <div
                      key={bucket.key}
                      className={styles.chartBar}
                      style={{ height }}
                      title={`${formatBucket(bucket, activityChart.granularity)}: ${bucket.count} ${bucket.count === 1 ? 'flush' : 'flushes'}`}
                    />
                  );
                })}
              </div>

              <div className={styles.chartLegend}>
                <span className={styles.chartLegendItem}>{chartRange[0]}</span>
                <span className={styles.chartLegendItem}>{chartRange[1]}</span>
              </div>

              <button
                className={styles.shareStatsButton}
                onClick={() => {
                  // Open a new window to compose a post on Bluesky
                  // Use handle from profile data if available, otherwise use the URL parameter
                  // The URL stays pinned to production even when this page is
                  // served from testing.flushes.app: this composes a public
                  // post, which should never carry a staging link.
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
                  <div key={index} className={styles.emojiCard} onPointerDown={soapSmall}>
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
              ? `${rollUpData.year} so far in the Internet’s Bathroom`
              : `${rollUpData.year} in the Internet’s Bathroom`}
          </p>

          <div className={styles.wrappedGrid}>
            <div className={styles.wrappedCard} onPointerDown={soap}>
              <div className={styles.wrappedValue}>{rollUpData.totalFlushes}</div>
              <div className={styles.wrappedLabel}>Total Flushes</div>
            </div>

            <div className={styles.wrappedCard} onPointerDown={soap}>
              <div className={styles.wrappedValue}>{rollUpData.daysActive}</div>
              <div className={styles.wrappedLabel}>Days Active</div>
            </div>

            <div className={styles.wrappedCard} onPointerDown={soap}>
              <div className={styles.wrappedEmoji}>{rollUpData.topEmoji}</div>
              <div className={styles.wrappedLabel}>Top Emoji</div>
            </div>

            <div className={styles.wrappedCard} onPointerDown={soap}>
              <div className={styles.wrappedValue}>{rollUpData.mostFlushesInDay}</div>
              <div className={styles.wrappedLabel}>Most in a Day</div>
            </div>

            <div className={styles.wrappedCard} onPointerDown={soap}>
              <div className={styles.wrappedValue}>{rollUpData.activeStreak} days</div>
              <div className={styles.wrappedLabel}>Longest Streak</div>
            </div>

            <div className={styles.wrappedCard} onPointerDown={soap}>
              <div className={styles.wrappedValue}>{rollUpData.mostActiveMonth}</div>
              <div className={styles.wrappedLabel}>Top Month</div>
            </div>

            <div className={styles.wrappedCard} onPointerDown={soap}>
              <div className={styles.wrappedValue}>{rollUpData.avgStatusLength}/59</div>
              <div className={styles.wrappedLabel}>Avg. Characters</div>
            </div>

            <div className={styles.wrappedCard} onPointerDown={soap}>
              <div className={styles.wrappedValue}>{rollUpData.mostFrequentTime}</div>
              <div className={styles.wrappedLabel}>Peak Flush Hour</div>
              <div className={styles.wrappedFootnote}>your local time</div>
            </div>
          </div>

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

            // Everything below is a lookup in maps the batch effect filled.
            // Nothing in this map fetches; a drawer's thread is fetched on tap.
            //
            // The id is built from the uri rather than from the row's position:
            // an id is only useful if it names the same element for as long as
            // that element exists, and "Load more" renumbers every row below it.
            // Stripped to alphanumerics because a DID contains colons, which are
            // legal in an id but a trap for anything that later wants to select
            // one.
            const rowId = `${rowIdBase}-${entry.uri.replace(/[^A-Za-z0-9]/g, '')}`;
            const isOpen = openUri === entry.uri;
            const rowCounts = counts[entry.uri] ?? null;
            // The index's number plus whatever the viewer has done to this row
            // since, which is how the line stays level with the drawer's own
            // total instead of sitting one behind it. Only where there is a
            // number to add to: on a row the batch route could not answer for, a
            // lone reaction of the viewer's own would print as the whole truth.
            const reactionCount = rowCounts
              ? Math.max(0, safeCount(rowCounts.reactions) + (reactionDelta[entry.uri] ?? 0))
              : 0;
            const replyCount = safeCount(rowCounts?.replies);
            const ordinal = ordinals[entry.uri];
            const milestone = typeof ordinal === 'number' ? milestoneFor(ordinal) : null;
            // Placement and tilt are hashed from the flush's own uri, never from
            // its position — see lib/sticker-placement.ts. Rows here are stable,
            // but the sticker has to sit in the same place on this page as it
            // does in a feed that prepends, and the same key is what guarantees
            // that.
            const sticker = milestone ? stickerPlacementFor(entry.uri) : null;

            return (
              <div
                key={entry.id}
                className={`${styles.feedItem} ${milestone ? styles.milestoneItem : ''} ${
                  isOpen ? styles.openItem : ''
                }`}
              >
                <div className={styles.rowHead}>
                  {/* Overhangs the card, tilted, in one of five hashed
                      positions. It is decoration with words in it, so it is
                      left in the reading order — the label says what happened
                      and there is no other copy of that anywhere on the row.

                      Inside the head, and that is load-bearing: the head is the
                      flush, whereas the card is the flush plus whatever the
                      drawer is showing. Positioned against the card, three of
                      the five slots would drift off the thing they label the
                      moment the row was opened. The stylesheet adds the row's
                      padding back on so the overhang still clears the card's
                      edge. */}
                  {milestone && sticker && (
                    <span
                      className={styles.sticker}
                      data-slot={sticker.slot}
                      style={{ '--sticker-tilt': `${sticker.rotation}deg` } as CSSProperties}
                      title={`This was their ${milestone.label}`}
                    >
                      <span aria-hidden="true" className={styles.stickerEmoji}>
                        {milestone.emoji}
                      </span>
                      {milestone.label}
                    </span>
                  )}

                  {/* The row's tap opens the sheet, so it belongs to a real
                      <button>: aria-haspopup names what kind of thing it opens,
                      aria-expanded says whether it is up, and Enter and Space
                      work because it is a button rather than a div wearing an
                      onClick. There is no aria-controls — what it opens is a
                      dialog in the top layer, not a region in this subtree. */}
                  <button
                    type="button"
                    id={rowId}
                    className={styles.rowToggle}
                    aria-haspopup="dialog"
                    aria-expanded={isOpen}
                    aria-label={`Reactions and replies on the flush posted ${relativeTime}`}
                    onClick={() => toggleDrawer(entry.uri)}
                  />

                  <div className={styles.content}>
                    <div className={styles.contentLeft}>
                      <span className={styles.emoji} data-tone={toneFor(entry.uri)}>
                        {entry.emoji}
                      </span>
                      <span className={styles.author}>@{handle}</span>
                      <span className={styles.text}>
                        {flushTextFor(entry, handle)}
                      </span>
                    </div>
                    <div className={styles.contentRight}>
                      {/* Time on top, engagement under it, matching the home
                          feed: stacked they pair off with the two lines on the
                          left instead of crowding the flush text out of the
                          middle of the row. */}
                      <div className={styles.meta}>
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
                        {/* At rest the row says only how much there is, under the
                            time, and reactions and replies say it in one number:
                            from outside the row they are the same fact, that
                            somebody answered. Nothing at all when there is
                            nothing, because a column of "0 reactions" would be
                            forty rows of noise saying the same thing. The wells
                            themselves are in the drawer.

                            Read aloud rather than hidden, unlike the home feed's
                            copy of this line: the row's own button is labelled
                            with a time here, not with its engagement, so this is
                            the only place a reader is told. The words are in the
                            visible text now, so the screen-reader-only nouns that
                            used to prop up the glyphs are gone. */}
                        {reactionCount + replyCount > 0 && (
                          <span className={styles.counts}>
                            {(reactionCount + replyCount).toLocaleString('en-US')}{' '}
                            {reactionCount + replyCount === 1 ? 'reaction' : 'reactions'}
                          </span>
                        )}
                      </div>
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
      {/* One sheet for the whole profile rather than a panel per row. Same
          component the feed opens, wired to this page's own thread state. */}
      <FlushSheet
        isOpen={openUri !== null}
        onClose={() => {
          if (openUri !== null) toggleDrawer(openUri);
        }}
        flush={
          sheetEntry
            ? {
                emoji: sheetEntry.emoji,
                author: handle,
                text: flushTextFor(sheetEntry, handle),
                timestamp: (
                  <time dateTime={sheetEntry.createdAt}>
                    {formatRelativeTime(sheetEntry.createdAt)}
                  </time>
                ),
              }
            : null
        }
      >
        {sheetEntry && (
          <EngagementDrawer
            subject={{ uri: sheetEntry.uri, cid: sheetEntry.cid }}
            counts={counts[sheetEntry.uri] ?? null}
            replies={threads[sheetEntry.uri] ? mergeThread(threads[sheetEntry.uri]) : []}
            loading={threads[sheetEntry.uri]?.loading ?? true}
            signedIn={isAuthenticated}
            viewerDid={session?.sub ?? null}
            myReactionUri={myReactions[sheetEntry.uri]?.uri ?? null}
            myEmoji={myReactions[sheetEntry.uri]?.emoji ?? null}
            onReact={(emoji) => handleReact(sheetEntry, emoji)}
            onUnreact={() => handleUnreact(sheetEntry)}
            onReply={(text, emoji, parent) =>
              handleReply({ uri: sheetEntry.uri, cid: sheetEntry.cid }, text, emoji, parent)
            }
            onDeleteReply={(replyUri) => handleDeleteReply(sheetEntry.uri, replyUri)}
            error={reactionErrors[sheetEntry.uri] ?? null}
            reactors={reactors[sheetEntry.uri] ?? []}
            // The sheet is already the tray. See the prop.
            flat
          />
        )}
      </FlushSheet>
    </div>
  );
}
