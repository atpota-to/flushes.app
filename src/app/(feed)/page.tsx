'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import Link from 'next/link';
import { AtSign, LogIn } from 'lucide-react';
import styles from './page.module.css';
import { useAuth } from '@/lib/auth-context';
import { sanitizeText, violatesPostingRules } from '@/lib/content-filter';
import { formatRelativeTime } from '@/lib/time-utils';
import DonationRow from '@/components/DonationRow';
import EditFlushModal from '@/components/EditFlushModal';
import ComposeFlushModal from '@/components/ComposeFlushModal';
import EngagementDrawer from '@/components/EngagementDrawer';
import FlushSheet from '@/components/FlushSheet';
import FirstFlushNote from '@/components/FirstFlushNote';
import SwipeToReact from '@/components/SwipeToReact';
import FundraiserBar from '@/components/FundraiserBar';
import { FeedRowSkeleton } from '@/components/Skeleton';
import { DONATIONS_ENABLED, parseDonations, type Donation } from '@/lib/donations';
import { DONOR_BADGE_TITLE, DONOR_EMOJI, DONOR_STICKER_LABEL } from '@/lib/donors';
import { ALL_GENDER_LINE } from '@/lib/fundraiser';
import { isAllowedEmoji, type FlushEmoji } from '@/lib/flush-emoji';
import { toneFor } from '@/lib/emoji-tone';
import { milestoneFor } from '@/lib/milestones';
import { FLUSHING_NSID } from '@/lib/oauth/scopes';
import { secondStickerPlacementFor, stickerPlacementFor } from '@/lib/sticker-placement';
import { useDonors } from '@/lib/useDonors';
import {
  REACTION_EMOJI_LABELS,
  toReactionEmoji,
  type ReactionEmoji,
} from '@/lib/reaction-emoji';
import { parseAtUri, type FlushEntry } from '@/lib/types/flush';
import { insertByRecency } from '@/lib/flush-order';
import type {
  HydratedReaction,
  HydratedReply,
  InteractionCounts,
  StrongRef,
} from '@/lib/types/interactions';
import { fetchJson, isAbortError, errorMessage, useJsonQuery } from '@/lib/fetch-json';
import { useFlushActions } from '@/lib/useFlushActions';
import { useFlushStream } from '@/lib/useFlushStream';
import { useSound } from '@/lib/sound-context';

/** Rate limit: this many flushes inside RATE_LIMIT_WINDOW_MS. */
const RATE_LIMIT_MAX = 2;
const RATE_LIMIT_WINDOW_MS = 30 * 60 * 1000;
/** How many placeholder rows to show before the first feed response lands. */
const SKELETON_ROWS = 6;

/** How long the droplet class stays on a live arrival. A hair past the
 *  animation's own 620ms, so the row is never stripped mid-landing. */
const DROPLET_MS = 800;

/** The floor between two drips. See the note where it is used. */
const DRIP_THROTTLE_MS = 700;

/**
 * How many flush URIs one interaction/ordinal request may carry.
 *
 * Both batch routes cap at 25. They do NOT take the same parameter, and there
 * is no wrapper hiding that: `/api/flush/interactions` wants `uri` REPEATED,
 * `/api/flushes/ordinals` wants a single comma-separated `uris`. See
 * `loadBatch` below, where the two URLSearchParams are built side by side.
 */
const BATCH_URIS = 25;

/**
 * How long the queue of unasked URIs is allowed to fill before it is drained.
 *
 * The first page arrives in one setState, so it drains as a single batch. Live
 * Jetstream rows arrive one at a time, and asking per arrival would be exactly
 * the request-per-row shape the batch routes exist to prevent — under a busy
 * firehose that is several requests a second. A third of a second of coalescing
 * turns a burst into one call and is imperceptible for a count that is
 * ornamental until it lands.
 */
const BATCH_DELAY_MS = 300;

/**
 * How long a closing drawer stays mounted, so it can animate shut.
 *
 * It matches --dur-4, the duration the grid-template-rows transition runs for.
 * The row that is closing has to keep its content for exactly that long — an
 * empty wrapper has nothing to collapse and the panel would simply vanish —
 * and then let go of it, because React 18 has no `inert` prop and a mounted
 * panel at zero height still puts its buttons in the tab order.
 */
const DRAWER_CLOSE_MS = 520;

/** Anything off the wire can be absent, negative or NaN; a count cannot. */
function safeCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

/** Anything off the wire can be absent, negative or NaN; a depth cannot. */
function depthOf(reply: HydratedReply): number {
  const raw = reply.depth;
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

/**
 * Put a reply written this session where the server would eventually put it.
 *
 * `/api/flush/replies` returns the thread in pre-order — every reply
 * immediately followed by its own subtree — and `ReplyThread` renders that
 * order as it stands. Appending a locally-written reply to the end of the array
 * would be right for a top-level reply and wrong for a nested one, which would
 * land at the bottom of the thread indented under a stranger. So it goes in
 * directly after its parent's subtree: walk forward from the parent while the
 * rows are deeper than it, and insert at the first row that is not.
 *
 * The same function exists in FlushPageClient, which is where the reasoning is
 * written out at length. It is duplicated rather than shared because the two
 * pages hold their threads differently — that page merges an index fetch
 * against locally-held writes in both directions, this one reads a thread once
 * when the drawer opens and never re-reads it, so there is nothing here for a
 * shared module to abstract over yet.
 */
function insertReply(list: readonly HydratedReply[], reply: HydratedReply): HydratedReply[] {
  const parentIndex = list.findIndex((row) => row.uri === reply.parentUri);
  if (parentIndex === -1) return [...list, reply];

  const parentDepth = depthOf(list[parentIndex]);
  let at = parentIndex + 1;
  while (at < list.length && depthOf(list[at]) > parentDepth) at += 1;

  return [...list.slice(0, at), reply, ...list.slice(at)];
}

/**
 * The author's handle when there is one worth printing, or null.
 *
 * Two kinds of row arrive without one. The firehose worker denormalises
 * `handle` onto the indexed row and writes 'unknown' when it could not resolve
 * one, and `toFlushEntry` passes that through. A flush this tab has just
 * written falls back to the author's DID when the viewer's own handle has not
 * resolved yet — see `handlePost`. Neither is a name, and neither is a profile
 * address, so both are treated as absent.
 */
function printableHandle(entry: FlushEntry): string | null {
  const handle = entry.authorHandle;
  if (!handle || handle === 'unknown' || handle.startsWith('did:')) return null;
  return handle;
}

/**
 * The drawer trigger's accessible name.
 *
 * The trigger is the whole row and carries no visible text of its own, so it
 * needs one — and it has to say which flush it belongs to, or a screen reader's
 * list of buttons is twenty identical "Reactions and replies". The counts go in
 * here rather than being read off the visible "🚽 3 · 💬 1", which is marked
 * aria-hidden precisely so it is not announced twice.
 *
 * Deliberately not "Show"/"Hide": aria-expanded already carries the state, and
 * a name that changes with it is announced as a second, contradictory answer.
 */
function engagementLabel(
  entry: FlushEntry,
  reactions: number,
  replies: number,
  /** The viewer's own reaction on this row, if they have one. */
  mine: string | null = null,
): string {
  const handle = printableHandle(entry);
  const whose = handle ? `@${handle}’s flush` : 'this flush';

  const parts: string[] = [];
  if (reactions > 0) {
    parts.push(`${reactions.toLocaleString('en-US')} ${reactions === 1 ? 'reaction' : 'reactions'}`);
  }
  if (replies > 0) {
    parts.push(`${replies.toLocaleString('en-US')} ${replies === 1 ? 'reply' : 'replies'}`);
  }
  // Last, and spoken rather than glyphed. The row prints this as an emoji
  // beside the count, which is the one part of the swipe's answer a reader
  // cannot see happen — so it is said here, in the same breath as the numbers,
  // rather than left to be inferred from a total that went up by one.
  if (mine) {
    parts.push(`you reacted with ${REACTION_EMOJI_LABELS[toReactionEmoji(mine)].toLowerCase()}`);
  }

  const tail = parts.length > 0 ? parts.join(', ') : 'none yet';
  return `Reactions and replies on ${whose}: ${tail}`;
}

/**
 * Where a flush lives, or null when it cannot be linked to.
 *
 * The permalink is `/flush/<handle>/<rkey>`, so it needs both a parseable
 * at:// URI and a handle. Linking to `/flush/unknown/<rkey>` would be a
 * guaranteed 404, so a row without one keeps a plain timestamp.
 *
 * Deliberately not gated on whether the index has the flush yet: the permalink
 * page reads the record straight from the author's PDS when the firehose
 * consumer has not caught up, which is exactly the case a flush written a
 * second ago is in.
 */
function permalinkFor(entry: FlushEntry): string | null {
  const parsed = parseAtUri(entry.uri);
  if (!parsed || parsed.collection !== FLUSHING_NSID) return null;
  const handle = printableHandle(entry);
  if (!handle) return null;
  return `/flush/${encodeURIComponent(handle)}/${encodeURIComponent(parsed.rkey)}`;
}

/**
 * What a feed row actually prints for a flush.
 *
 * Lifted verbatim out of the JSX, where it was a four-deep nested ternary. The
 * ".is" branch exists because "@dame.is is flushing" reads as a stutter, so the
 * leading "is " is dropped for handles that already end in it.
 */
function displayText(entry: FlushEntry): string {
  const handleEndsWithIs = Boolean(printableHandle(entry)?.endsWith('.is'));

  if (!entry.text) {
    return handleEndsWithIs ? 'flushing' : 'is flushing';
  }

  if (handleEndsWithIs && sanitizeText(entry.text).toLowerCase().startsWith('is ')) {
    return entry.text.length > 63
      ? `${sanitizeText(entry.text.substring(3, 63))}...`
      : sanitizeText(entry.text.substring(3));
  }

  return entry.text.length > 60
    ? `${sanitizeText(entry.text.substring(0, 60))}...`
    : sanitizeText(entry.text);
}

/** "4 minutes" / "1 minute" / "less than a minute", for the rate-limit copy. */
function formatWait(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 1) return 'less than a minute';
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

/**
 * One row in the rendered list.
 *
 * The feed carries two kinds of thing now. A discriminated union rather than a
 * nullable donation field on FlushEntry: a donation has no author, no emoji, no
 * at:// URI and nothing to react to, so a single shape holding both would be a
 * dozen fields that are only ever set for one of them.
 */
type FeedRow =
  | { kind: 'flush'; entry: FlushEntry; pending: boolean }
  | { kind: 'donation'; donation: Donation };

/**
 * A timestamp as a number, with an unreadable one treated as very old.
 *
 * Flush timestamps come out of record bodies, which is whatever the author's
 * client wrote — the index holds a row claiming the year 1 AD. So this is
 * comparison-safe rather than correct: `NaN` would make every comparison below
 * false, which silently changes where a donation lands, and -Infinity at least
 * fails in a direction the merge handles (the donation goes above it, which is
 * true).
 */
function timeOf(iso: string): number {
  const parsed = new Date(iso).getTime();
  return Number.isNaN(parsed) ? -Infinity : parsed;
}

/**
 * Slot the donations into the flush list by time, without reordering a single
 * flush.
 *
 * That constraint is the whole of this function. The feed is ordered by database
 * id, not by `created_at`, precisely *because* the claimed timestamps are not
 * trustworthy — so sorting the merged list by date would re-order the flushes as
 * a side effect of adding a donation row, and one row in the index would jump
 * two thousand years. Instead the flush order is taken as given and each
 * donation is inserted at the first point where it is newer than the flush below
 * it.
 *
 * Optimistic rows are held at the head untouched. They are pinned to the top of
 * the feed by `visibleEntries` regardless of their timestamps — a flush you just
 * wrote belongs at the top until the index returns it in its proper place — and
 * merging by time would drop a donation above one.
 *
 * Donations older than the oldest loaded flush are dropped rather than parked at
 * the bottom. The list only holds the newest handful of donations, so an old one
 * would sit under the last flush on screen and then jump up the page when "load
 * older flushes" extended the window past it.
 */
function mergeFeedRows(
  entries: readonly { entry: FlushEntry; pending: boolean }[],
  donations: readonly Donation[],
): FeedRow[] {
  const rows: FeedRow[] = entries.map(({ entry, pending }) => ({
    kind: 'flush',
    entry,
    pending,
  }));
  if (donations.length === 0) return rows;

  // The optimistic rows, which stay where they are, and the rest, which the
  // donations are merged into.
  const firstConfirmed = rows.findIndex((row) => row.kind === 'flush' && !row.pending);
  const head = firstConfirmed === -1 ? rows : rows.slice(0, firstConfirmed);
  const body = firstConfirmed === -1 ? [] : rows.slice(firstConfirmed);

  // Sorted here rather than trusted from the route. The upstream is asked for
  // newest-first and answers that way, but the merge below is only correct on a
  // descending list, and that is cheap enough to guarantee locally.
  const ordered = [...donations].sort((a, b) => timeOf(b.createdAt) - timeOf(a.createdAt));

  // With no flushes loaded there is no window to be inside, so every donation
  // is shown and the empty feed reads as the fundraiser rather than as nothing.
  if (body.length === 0) {
    return [...head, ...ordered.map((donation): FeedRow => ({ kind: 'donation', donation }))];
  }

  const last = body[body.length - 1];
  const cutoff = last.kind === 'flush' ? timeOf(last.entry.createdAt) : -Infinity;
  const eligible = ordered.filter((donation) => timeOf(donation.createdAt) >= cutoff);

  const merged: FeedRow[] = [...head];
  let next = 0;
  for (const row of body) {
    const rowTime = row.kind === 'flush' ? timeOf(row.entry.createdAt) : -Infinity;
    while (next < eligible.length && timeOf(eligible[next].createdAt) >= rowTime) {
      merged.push({ kind: 'donation', donation: eligible[next] });
      next += 1;
    }
    merged.push(row);
  }
  // Only reachable for a donation that ties the oldest flush's timestamp, which
  // the filter above admits and the loop then never places.
  for (; next < eligible.length; next += 1) {
    merged.push({ kind: 'donation', donation: eligible[next] });
  }

  return merged;
}

export default function Home() {
  const {
    isAuthenticated,
    isLoading: authLoading,
    session,
    // Resolved once by the auth context. A flush written here is stamped with
    // it so the row that goes up carries the same identity the indexed copy
    // will arrive with, rather than standing in for it with "You".
    handle: viewerHandle,
  } = useAuth();
  const did = session?.sub;

  /**
   * Who has been marked as a fundraiser donor.
   *
   * One request for the whole page, shared with every other consumer on it —
   * see lib/useDonors. A row asks this a question it can answer without
   * touching the network, which is the only shape a per-row lookup is allowed
   * to take on this page.
   */
  const donors = useDonors();

  // The composer is a dialog, so all it needs from the page is whether it is
  // open; its own text, emoji, error and submitting state live inside it.
  const [composerOpen, setComposerOpen] = useState(false);

  /**
   * `/?compose=1` opens the composer on arrival.
   *
   * This is the target of the "New flush" shortcut in the web app manifest —
   * long-press the installed icon and the app launches straight into the thing
   * it is for, rather than at the feed with a tap still to go.
   *
   * Read off `window.location` rather than `useSearchParams()` on purpose: that
   * hook opts the whole route out of static rendering unless it is wrapped in
   * its own Suspense boundary, and this is a one-shot read of a parameter that
   * never changes while the page is mounted.
   *
   * Waits for `authLoading` because opening a composer at somebody whose
   * session is still being restored would show them the signed-out state of it.
   * Signed out, the parameter is simply consumed — the Sign In button is
   * already where the composer would have been.
   *
   * The parameter is stripped either way, so a refresh, a share, or a back
   * navigation does not reopen it.
   */
  const composeParamHandled = useRef(false);
  useEffect(() => {
    if (authLoading || composeParamHandled.current) return;

    const url = new URL(window.location.href);
    if (!url.searchParams.has('compose')) return;
    composeParamHandled.current = true;

    if (isAuthenticated) setComposerOpen(true);

    url.searchParams.delete('compose');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, [authLoading, isAuthenticated]);

  // Feed state.
  //
  // Three separate flags, because they mean three different things to the
  // reader. There used to be one `loading`, and the feed rendered
  // `{loading ? <spinner/> : <list/>}`, so refreshing or paginating unmounted
  // every row, collapsed the page to viewport height, and needed a manual
  // scroll save/restore to hide the damage.
  //   loading     - nothing on screen yet; show placeholder rows
  //   refreshing  - the list stays mounted; the Refresh button says so
  //   loadingMore - the list stays mounted; the Load-older button says so
  const [entries, setEntries] = useState<FlushEntry[]>([]);
  // Opaque keyset cursor from the API — `(sort_at, id)` of the last row the
  // database returned. The client used to derive this itself by digging the
  // oldest numeric id out of the list, which meant it had to know the feed's
  // ordering and special-case live rows that have no id yet. Null means the
  // bottom of the feed, so the Load-older button has something to hide on.
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * Flushes this tab has written but the feed API has not returned yet.
   *
   * A separate list rather than a prepend into `entries`, because a refresh
   * replaces `entries` wholesale with what the index knows — which for the few
   * seconds after writing a flush does not include it, so the row would appear,
   * then vanish, then come back.
   *
   * Rows are keyed by uri, so the optimistic row and the confirmed row share a
   * key and React updates in place instead of unmounting one row and mounting
   * another that looks identical. They look identical on purpose: the record
   * exists on the author's PDS before any of this runs — `handlePost` only adds
   * the row once the write has come back — so the row is not a guess, and the
   * only thing still catching up is our own index. These rows used to be drawn
   * recessed and captioned "Posting…", which said "not yet real" about a flush
   * that was already real and left the author reading "You" until a refresh.
   * What they do NOT have is anything derived from the index: the reaction
   * counts and the ordinal behind the milestone sticker are skipped until the
   * row is confirmed, because the index has no answer for them yet.
   */
  const [pendingEntries, setPendingEntries] = useState<FlushEntry[]>([]);
  const [newEntryUris, setNewEntryUris] = useState<Set<string>>(new Set());
  /**
   * Rows that arrived down the wire while somebody was looking, and should fall
   * in as a drop.
   *
   * Deliberately NOT `newEntryUris`, which the refresh path also fills: a
   * refresh can bring twenty rows at once and twenty droplets landing together
   * is weather, not an arrival. This set only ever has what Jetstream pushed,
   * it is cleared as soon as the animation is over, and the halo those rows
   * also wear is left to run on its own four-second clock.
   */
  const [dropletUris, setDropletUris] = useState<Set<string>>(new Set());

  /**
   * Whether this visitor has flushed since the page loaded.
   *
   * The only thing it drives is the one-time line under the composer; see
   * FirstFlushNote, which owns whether that line has already been shown on this
   * device and is what makes "once, ever" true rather than "once per load".
   */
  const [hasFlushed, setHasFlushed] = useState(false);

  // Tracks socket transitions so a *re*connect can trigger a catch-up fetch
  // while the first connect does not (the mount effect has already fetched).
  const hasConnected = useRef(false);
  const wasLive = useRef(false);

  // Whether the placeholder rows have already been handed over to real ones.
  const revealedRef = useRef(false);

  /**
   * Every flush this tab has written, by uri, for as long as the page is open.
   *
   * A write comes back down Jetstream a second or two later like anyone else's,
   * and without this the row you just posted re-announces itself: it re-runs
   * the droplet, wears the arrival halo a second time and plays the drip, all
   * for a flush that has been sitting at the top of the feed since you wrote
   * it. The refresh path already declined to highlight our own rows; the stream
   * path did not.
   *
   * A ref rather than derived from `pendingEntries`, because the row is removed
   * from that list at the moment the stream confirms it — which is the exact
   * moment this needs to be answered — and because it must stay true for the
   * rest of the session in case the same uri is replayed on a reconnect.
   */
  const ownWrites = useRef<Set<string>>(new Set());

  /**
   * Mark a row as having just landed: the arrival halo for four seconds, and
   * the droplet for the length of its animation.
   *
   * Shared by the two ways a row can appear under someone who is looking at the
   * feed — a live arrival, and a flush written in this tab. The drip sound is
   * not in here: the composer plays the flush itself on release, and a drop
   * landing on top of it is one sound too many for a single action.
   */
  const flagArrival = useCallback((uri: string) => {
    setNewEntryUris((current) => {
      const next = new Set(current);
      next.add(uri);
      return next;
    });
    // Cleared once the animation is over rather than left on the row: the class
    // is what starts it, so a row still wearing it would replay the landing on
    // the next render that touched the list.
    setDropletUris((current) => {
      const next = new Set(current);
      next.add(uri);
      return next;
    });
    setTimeout(() => {
      setDropletUris((current) => {
        if (!current.has(uri)) return current;
        const next = new Set(current);
        next.delete(uri);
        return next;
      });
    }, DROPLET_MS);
    // Let the highlight fade rather than pinning it forever.
    setTimeout(() => {
      setNewEntryUris((current) => {
        if (!current.has(uri)) return current;
        const next = new Set(current);
        next.delete(uri);
        return next;
      });
    }, 4000);
  }, []);

  // Live flushes. The feed used to be a Refresh button and a cachebuster; this
  // is the same stream the firehose worker consumes, opened in the visitor's
  // own browser so it costs the deployment nothing. The HTTP fetch below still
  // loads the first page — Jetstream only carries what happens from now on.
  //
  // `onCountCreate` and `onCountDelete` are deliberately not passed. They exist
  // for a caller keeping a running total, and the masthead's total is gone —
  // the fundraiser bar stands in its slot now. /stats still reports the count,
  // from the index rather than from the stream.
  const { play: playSound } = useSound();
  // A busy minute on the firehose can land several flushes a second, and one
  // drip per row would be a tap running. The droplet itself is fine at that
  // rate — the rows are in different places — but the sound stacks.
  const lastDripAt = useRef(0);

  const { status: streamStatus } = useFlushStream({
    onCreate: (entry) => {
      setEntries((current) =>
        // A create can arrive twice (reconnect replay), and our own flush
        // arrives here as well as via the optimistic path, so uri is the guard.
        //
        // Placed by timestamp rather than prepended. Almost every live arrival
        // is genuinely the newest and lands at the front either way, but a
        // record written with a backdated createdAt is exactly what put
        // yesterday evening's flushes above this morning's in the old feed —
        // and an unconditional prepend would reintroduce that on the client
        // after the server stopped doing it.
        current.some((e) => e.uri === entry.uri) ? current : insertByRecency(current, entry),
      );

      // Our own flush has already landed — `handlePost` put it on screen and
      // ran the arrival then. Everything below announces a row as new, and
      // announcing this one again reads as having posted twice.
      if (ownWrites.current.has(entry.uri)) return;

      flagArrival(entry.uri);

      const now = Date.now();
      if (now - lastDripAt.current > DRIP_THROTTLE_MS) {
        lastDripAt.current = now;
        playSound('drop');
      }
    },
    onUpdate: (uri, text, emoji) => {
      setEntries((current) =>
        current.map((e) => (e.uri === uri ? { ...e, text, emoji } : e)),
      );
    },
    onDelete: (uri) => {
      setEntries((current) => current.filter((e) => e.uri !== uri));
      setPendingEntries((current) => current.filter((e) => e.uri !== uri));
    },
  });

  /**
   * Apply an edit or a delete to every list this page holds flushes in.
   *
   * Both of them, because the pencil is live on a flush the moment it is
   * written and a flush written a moment ago lives in `pendingEntries`. Given
   * only `setEntries`, deleting one removed it from a list it was not in and
   * left the row on screen, still showing text that no longer existed in the
   * repo. A uri appears in at most one of the two, so running the transform
   * over both is a no-op on whichever does not hold it.
   */
  const updateEntries = useCallback(
    (transform: (list: FlushEntry[]) => FlushEntry[]) => {
      setEntries(transform);
      setPendingEntries(transform);
    },
    [],
  );

  const {
    editingFlush,
    setEditingFlush,
    actionError,
    actionSuccess,
    handleUpdate: handleUpdateFlush,
    handleDelete: handleDeleteFlush,
  } = useFlushActions({ session, updateEntries });

  // The /api/bluesky/stats seed that used to run here is gone with the
  // masthead counter it fed: one fetch on every home page view, for a number
  // nothing on this page prints any more.

  // The socket is opened without a cursor, so it carries nothing from while we
  // were disconnected — a tab that was backgrounded, or a network blip, leaves
  // a hole only HTTP can fill. Refetch on every reconnect, but not on the first
  // connect, where the mount effect has already done it.
  useEffect(() => {
    if (streamStatus === 'live') {
      if (wasLive.current) return;
      if (hasConnected.current) fetchLatestEntries(true);
      hasConnected.current = true;
      wasLive.current = true;
    } else {
      wasLive.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamStatus]);

  // One in-flight feed request at a time. Without this, double-clicking
  // Refresh (or refreshing while "load older" was still running) interleaved
  // two responses and whichever landed last won.
  const feedRequest = useRef<AbortController | null>(null);
  // ...but "the newest request overall" is not the same question as "am I still
  // the newest request of my kind". A load-older aborts an in-flight refresh, so
  // if the refresh skipped its cleanup on abort the Refresh button would spin
  // forever. Each kind therefore tracks its own latest controller and only
  // clears the flag it owns.
  const latestFeedFetch = useRef<AbortController | null>(null);
  const latestOlderFetch = useRef<AbortController | null>(null);

  useEffect(() => {
    // Fetch the latest entries when the component mounts
    fetchLatestEntries(true); // Force refresh on initial load
    return () => feedRequest.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Put the viewer's handle on a row they wrote before it had resolved.
   *
   * The lookup runs on page load and a flush cannot be written until somebody
   * has typed one, so a row normally has the handle from the moment it exists.
   * This covers the narrow case where it does not — a very fast first flush, or
   * a slow identity lookup — by filling it in when the answer lands, rather than
   * leaving that row labelled "You" until the index returns it.
   */
  useEffect(() => {
    if (!viewerHandle || !did) return;
    setPendingEntries((current) => {
      if (!current.some((entry) => entry.authorDid === did && entry.authorHandle !== viewerHandle))
        return current;
      return current.map((entry) =>
        entry.authorDid === did ? { ...entry, authorHandle: viewerHandle } : entry,
      );
    });
  }, [viewerHandle, did]);

  // The list as rendered: optimistic rows first, then the server's, minus any
  // optimistic row the server has since confirmed, minus anything wearing an
  // emoji that is no longer in the approved set.
  const visibleEntries = useMemo(() => {
    const knownUris = new Set(entries.map((entry) => entry.uri));
    return [
      ...pendingEntries
        .filter((entry) => !knownUris.has(entry.uri))
        .map((entry) => ({ entry, pending: true })),
      ...entries.map((entry) => ({ entry, pending: false })),
    ].filter(({ entry }) => isAllowedEmoji(entry.emoji));
  }, [entries, pendingEntries]);

  /* ---------------------------------------------------------------------
   * Donations — off. See the note at the top of lib/donations for why.
   *
   * `DONATIONS_ENABLED` is false, so the URL passed to `useJsonQuery` is null
   * and no request is made: that is the hook's own documented way to hold off,
   * the same mechanism the profile search uses while a debounce settles. There
   * is no route behind that path any more either, so this is belt and braces —
   * the flag is what stops the request, and the deleted route is what makes it
   * impossible.
   *
   * The rest of the pipeline stays wired on purpose. `parseDonations` gets
   * undefined and answers with an empty array, `mergeFeedRows` returns the flush
   * list untouched, and the feed is exactly what it was before donations
   * existed. Flipping the flag alone will not bring them back; it needs a source
   * to read, which is the whole discussion in lib/donations.
   *
   * When it was on: one request per page load to an edge-cached route, no
   * refetch and no stream, because a donation happens on another website and a
   * timer in every open tab is what the Jetstream socket exists to avoid.
   * ------------------------------------------------------------------ */
  const { data: donationData } = useJsonQuery<{ donations?: unknown }>(
    DONATIONS_ENABLED ? '/api/fundraiser/donations' : null,
  );
  // Re-checked on this side rather than trusted from the response, for the
  // reason `parseFundraiserTotal` is: the payload would be CDN-cached, so a copy
  // minted by an older deployment can outlive the code that made it.
  const donations = useMemo(
    () => parseDonations(donationData?.donations),
    [donationData],
  );

  /** The two kinds of row, interleaved. See `mergeFeedRows`. */
  const feedRows = useMemo(
    () => mergeFeedRows(visibleEntries, donations),
    [visibleEntries, donations],
  );

  /**
   * The row allowed to show what a swipe is.
   *
   * The first confirmed flush in the list, by uri rather than by index, so a
   * live arrival prepending itself does not hand the demonstration to a
   * different row halfway through it. Donations are not swipeable, so they
   * cannot be it. Nor can a flush this tab has just written — that row is
   * reactable like any other now, but it appears behind a composer that is
   * still closing over it, and a demonstration that runs once per device should
   * not be spent under a sheet.
   */
  const hintUri = useMemo(() => {
    for (const row of feedRows) {
      if (row.kind === 'flush' && !row.pending) return row.entry.uri;
    }
    return null;
  }, [feedRows]);


  /* ---------------------------------------------------------------------
   * Interactions: reaction/reply counts, ordinals, and the viewer's own
   * reactions.
   *
   * All three are batched or fetched once. Nothing in this section may be
   * moved into the row map below — a request per row is the shape that took
   * /api/bluesky/stats to ~1,500 outbound calls per page view before the
   * audit, and it is exactly what the two batch routes exist to prevent.
   * ------------------------------------------------------------------ */

  // Both accumulate rather than replace: a second page of older flushes must
  // not blank the counts already on screen for the first.
  const [counts, setCounts] = useState<Record<string, InteractionCounts>>({});
  const [ordinals, setOrdinals] = useState<Record<string, number>>({});
  // Flush uri -> the viewer's own reaction on it.
  const [myReactions, setMyReactions] = useState<
    Record<string, { uri: string; emoji: string }>
  >({});
  /**
   * Flush uri -> what the viewer has just asked for on that row, before the
   * write that will make it true has come back. An emoji for a reaction going
   * on, null for one coming off, and no key at all for a row with nothing in
   * flight.
   *
   * `myReactions` cannot do this job, and the reason is the record uri it
   * carries: there isn't one until the PDS answers. Handing `ReactionBar` an
   * invented uri would give it something it could offer to delete, and handing
   * it an empty string is what it reads as "not mine" — so the optimistic
   * answer lives beside the confirmed one rather than inside it, and only the
   * two places that want the *viewer's belief* rather than a record consult it:
   * the swipe, which has to know whether the next swipe takes the reaction back,
   * and the mark on the row.
   *
   * Held apart per row and stamped with a sequence number, so of two reactions
   * on the same flush in quick succession the older one landing cannot clear the
   * newer one's mark.
   */
  const [pendingReactions, setPendingReactions] = useState<
    Record<string, { seq: number; emoji: ReactionEmoji | null }>
  >({});
  const reactionSeq = useRef(0);
  /**
   * The newest action started against each row.
   *
   * Two writes against one flush do not come back in the order they were sent —
   * they are separate calls to a PDS, and swapping 🧻 for 🪠 in under a second
   * sends both. Whichever lands second used to be the one whose record the row
   * kept, so a swap could settle on the reaction the viewer had just moved off.
   * Every write checks here before recording itself, and a write that has been
   * overtaken records nothing: the row already shows the newer answer, and the
   * newer action is the one that cleans up what it replaced.
   */
  const latestAction = useRef<Map<string, number>>(new Map());
  /**
   * Reaction writes this tab has started and not finished, per row.
   *
   * Only a removal needs these, and it needs them for one reason: it has to name
   * the record it is deleting, and a reaction made half a second ago has no name
   * yet. Without this a fast react-then-unreact swiped the mark off the row and
   * then watched the create land and put it back, because the removal had
   * nothing to delete and quietly did nothing.
   *
   * Resolves to the created record's uri, or to null if the write failed. Never
   * rejects — a rejection here would be one nobody is waiting on at the time it
   * happens.
   */
  const pendingCreate = useRef<Map<string, Promise<string | null>>>(new Map());
  // Flush uri -> why the last reaction attempt on that row failed. Per row, so
  // one refusal does not put an error under every flush on the page.
  const [reactionErrors, setReactionErrors] = useState<Record<string, string>>({});
  /**
   * Flush uri -> what the viewer's own writes have added to it since the index
   * was asked, held apart from `counts` rather than folded into it.
   *
   * `counts` is Constellation's answer and has to stay Constellation's answer
   * while a drawer is open on the row. `ReactionBar` applies the viewer's own
   * reaction as a signed delta on top of whatever total it is handed, and stands
   * that delta down only once the total it was given moves past the one it
   * recorded — so a +1 written into `counts` in the same commit that tells the
   * bar the viewer has reacted is counted twice, once by each of them, and the
   * drawer reads 5 where the truth is 4.
   *
   * The at-rest line beside the timestamp has no such component behind it, which
   * is what this exists for: it is the row's own copy of the delta the open
   * drawer is already showing. `settleReactionDelta` folds it into `counts` when
   * the row closes and the bar holding the other copy goes away — safe at that
   * moment precisely because the bar reads the increase as the server catching
   * up and drops its own.
   */
  const [reactionDelta, setReactionDelta] = useState<Record<string, number>>({});

  // URIs already sent to the batch routes, so a re-render never re-asks.
  const askedFor = useRef<Set<string>>(new Set());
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

  /**
   * One page of rows, two requests.
   *
   * The query strings are different shapes and there is no wrapper hiding it:
   * `/api/flush/interactions` takes `uri` repeated, `/api/flushes/ordinals`
   * takes one comma-separated `uris`. Getting it the wrong way round is a 400,
   * so they are built next to each other here.
   *
   * They also fail differently. The interactions route is contracted never to
   * 5xx — an unreadable index still answers 200 with `indexAvailable: false` —
   * whereas ordinals talks to our own database and a failure there really is a
   * 500. `fetchJson` throws on any non-2xx, so both land in the same catch;
   * neither is worth a banner, because a missing badge or a missing count is a
   * row that simply says less.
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
          // A URI absent from the map is "we could not ask about that one",
          // not zero, so absent keys are left absent and the row renders no
          // number rather than a confident nought.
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

  // Queue anything on screen we have not asked about yet. Pending rows are
  // skipped: this tab wrote them a moment ago, so the index has nothing for
  // them, and the confirmed row that replaces one carries the same uri and is
  // queued then.
  useEffect(() => {
    const fresh: string[] = [];
    for (const { entry, pending } of visibleEntries) {
      if (pending) continue;
      if (askedFor.current.has(entry.uri)) continue;
      const parsed = parseAtUri(entry.uri);
      if (!parsed || parsed.collection !== FLUSHING_NSID) continue;
      askedFor.current.add(entry.uri);
      fresh.push(entry.uri);
    }
    askQueue.current.push(...fresh);

    // Armed from the queue's length rather than from `fresh`, so a run that
    // adds nothing new still re-arms a timer that was cancelled out from under
    // it. Strict Mode does exactly that on mount — it tears the effect above
    // down and builds it again, and its cleanup clears this timer — and
    // without the re-arm the first page's counts would never be asked for in
    // development.
    if (askQueue.current.length > 0 && askTimer.current === null) {
      askTimer.current = setTimeout(drainAskQueue, BATCH_DELAY_MS);
    }
  }, [visibleEntries, drainAskQueue]);

  /**
   * What the viewer has already reacted to, read from their own PDS.
   *
   * Not from Constellation: the backlink index lags the firehose by seconds,
   * so straight after reacting it still reports nothing and the button would
   * flicker back to unpressed. The user's own repo is authoritative and
   * immediate. One call per session, not one per row.
   */
  useEffect(() => {
    if (!session) {
      // Functional form so React can bail out: signing out has to clear both,
      // but a signed-out first render must not schedule a second one to
      // replace an empty object with another empty object.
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
        // recoverable — reacting again just writes another record — where a
        // blocked feed would not be.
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
   * Fold a row's pending delta into its count, once the drawer that was also
   * showing it has been closed.
   *
   * Only where a count already exists. An absent key means the batch route could
   * not answer for that flush, and writing one now would turn "we do not know"
   * into a confident number that happens to be 1 — the at-rest line stays silent
   * on those rows for the same reason, so the delta is simply dropped.
   */
  const settleReactionDelta = (uri: string) => {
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
  };

  /**
   * Put the viewer's intent on the row now, and hand back the token that owns
   * it. See `pendingReactions`.
   */
  const markPending = (uri: string, emoji: ReactionEmoji | null): number => {
    const seq = reactionSeq.current + 1;
    reactionSeq.current = seq;
    latestAction.current.set(uri, seq);
    setPendingReactions((current) => ({ ...current, [uri]: { seq, emoji } }));
    return seq;
  };

  /** Whether this action is still the newest on its row. See `latestAction`. */
  const isLatest = (uri: string, seq: number): boolean =>
    latestAction.current.get(uri) === seq;

  /**
   * Stand the mark down, but only if it is still ours.
   *
   * A later action on the same row has already replaced what this one was
   * showing, and clearing it here would drop the newer answer back to whatever
   * the last confirmed record says — which is the older one.
   */
  const clearPending = (uri: string, seq: number) => {
    setPendingReactions((current) => {
      if (current[uri]?.seq !== seq) return current;
      const next = { ...current };
      delete next[uri];
      return next;
    });
  };

  /**
   * What the viewer believes their reaction on a row is: the write in flight if
   * there is one, the confirmed record otherwise.
   *
   * This is the answer the *gesture* needs. `myReactions` is the answer a
   * *record* needs — which is why `ReactionBar` is still given that one, and
   * still applies its own delta over it, untouched by any of this.
   */
  const viewerEmoji = (uri: string): string | null => {
    const flight = pendingReactions[uri];
    if (flight) return flight.emoji;
    return myReactions[uri]?.emoji ?? null;
  };

  /**
   * React to a flush, or swap the reaction already on it.
   *
   * Optimistic, and it is the swipe that makes it worth being: a gesture's whole
   * claim is that it is faster than the control it replaces, and one that waits
   * on a PDS before admitting it happened gives that back. The bar in the sheet
   * has its own busy state to say the same thing, so it loses nothing here.
   *
   * The optimism is deliberately kept out of `myReactions`. That record is what
   * `ReactionBar` derives its own count delta from, and a flip written into it
   * and then reverted tells the bar the count moved twice — once in each
   * direction — leaving it a reaction short of what the index reported. So the
   * belief goes in `pendingReactions`, which the bar never sees, and
   * `myReactions` still changes exactly once, when the write comes back.
   */
  const handleReact = async (entry: FlushEntry, emoji: ReactionEmoji) => {
    if (!session) return;
    const previous = myReactions[entry.uri] ?? null;
    // Whether the row already carries a reaction of theirs — asked of what the
    // viewer believes rather than of what is on record, because the two come
    // apart for the length of a write and it is the belief the total has to
    // agree with. Reacting, taking it straight back and reacting again would
    // otherwise leave the count a step below the reaction it is counting.
    const hadOne = viewerEmoji(entry.uri) !== null;
    // A reaction of theirs whose own write has not come back yet, read before
    // this one takes its place in the map. It is the other thing that can need
    // replacing, and the only handle on it there is.
    const replacing = previous ? null : (pendingCreate.current.get(entry.uri) ?? null);
    setReactionError(entry.uri, null);

    const seq = markPending(entry.uri, emoji);
    // Only a first reaction moves the total; swapping one glyph for another
    // replaces the record.
    if (!hadOne) nudgeReactionCount(entry.uri, 1);

    // Registered before it is awaited, so a removal arriving mid-write has
    // something to wait on. Resolves to the uri or to null; see `pendingCreate`.
    const write = (async (): Promise<string> => {
      const { createReaction } = await import('@/lib/api-client');
      // The cid may be empty — Jetstream does not always carry one, so the
      // newest row on screen is exactly the one that reaches here without it.
      // createReaction resolves it against the flush's own repo; inventing one
      // here would write a strongRef that points at nothing.
      const created = await createReaction(session, {
        subject: { uri: entry.uri, cid: entry.cid },
        emoji,
      });
      return created.uri;
    })();
    const settled: Promise<string | null> = write.catch(() => null);
    pendingCreate.current.set(entry.uri, settled);

    try {
      const createdUri = await write;
      // Only if nothing has happened on this row since. An overtaken write must
      // not put its glyph back on a row that has moved on — but it still has a
      // record in the repo, which is what the overtaking action deletes below.
      if (isLatest(entry.uri, seq)) {
        setMyReactions((current) => ({
          ...current,
          [entry.uri]: { uri: createdUri, emoji },
        }));
      }
      clearPending(entry.uri, seq);

      // Changing your mind: the new record is already the one on screen, so
      // the old one is cleaned up afterwards and a failure to remove it costs
      // an extra count rather than the reaction the user just asked for. The
      // one being replaced may still have been in the air when this started,
      // in which case its uri arrives with it.
      const replacedUri = previous ? previous.uri : await replacing;
      if (replacedUri && replacedUri !== createdUri) {
        try {
          const { deleteReaction } = await import('@/lib/api-client');
          await deleteReaction(session, replacedUri);
        } catch (err) {
          console.error('Failed to remove the reaction being replaced:', err);
        }
      }
    } catch (err) {
      console.error('Failed to react:', err);
      // Back to whatever the last confirmed record says. The mark leaving the
      // row is the report: there is no bar on a closed row to put a message
      // under, and a toast for a reaction is louder than the reaction was.
      clearPending(entry.uri, seq);
      if (!hadOne) nudgeReactionCount(entry.uri, -1);
      // The message may be SCOPE_UPGRADE_REQUIRED, which ReactionBar turns
      // into the sign-out-and-back-in notice. It is compared there against the
      // constant it is exported as, so it is passed straight through.
      setReactionError(entry.uri, errorMessage(err));
    } finally {
      if (pendingCreate.current.get(entry.uri) === settled) {
        pendingCreate.current.delete(entry.uri);
      }
    }
  };

  const handleUnreact = async (entry: FlushEntry) => {
    if (!session) return;
    // As far as the viewer is concerned there is nothing here to take back —
    // either they never reacted, or a removal is already on its way. A second
    // -1 for the same reaction would take the row's total below the truth.
    if (viewerEmoji(entry.uri) === null) return;

    const existing = myReactions[entry.uri] ?? null;
    // Nothing confirmed, but possibly something in the air — a reaction swiped
    // on and straight back off again. See `pendingCreate`.
    const flight = existing ? null : pendingCreate.current.get(entry.uri);
    if (!existing && !flight) return;
    setReactionError(entry.uri, null);

    const seq = markPending(entry.uri, null);
    nudgeReactionCount(entry.uri, -1);

    // Resolved rather than rejected on failure, so this is the create's own
    // error to report and not a second copy of it.
    const uri = existing ? existing.uri : await flight;
    if (!uri) {
      // The create failed, so there is no record to remove and it has already
      // put its own +1 back. Standing this -1 down leaves the row where it
      // started, which is where the truth is.
      clearPending(entry.uri, seq);
      nudgeReactionCount(entry.uri, 1);
      return;
    }

    try {
      const { deleteReaction } = await import('@/lib/api-client');
      await deleteReaction(session, uri);
      // Same rule as the create: a removal that has been overtaken by a fresh
      // reaction must not clear the record that reaction just wrote.
      if (isLatest(entry.uri, seq)) {
        setMyReactions((current) => {
          const next = { ...current };
          delete next[entry.uri];
          return next;
        });
      }
      clearPending(entry.uri, seq);
    } catch (err) {
      console.error('Failed to remove reaction:', err);
      clearPending(entry.uri, seq);
      nudgeReactionCount(entry.uri, 1);
      setReactionError(entry.uri, errorMessage(err));
    }
  };

  /* ---------------------------------------------------------------------
   * The engagement drawer
   *
   * At rest a row shows a count beside its timestamp and nothing else. The
   * wells, the reactor line, the thread and the composer live in a panel that
   * expands inside the card when the row is tapped.
   *
   * One row at a time, which is what keeps this affordable: the counts above
   * are still batched for the whole page in one request, and the only thing
   * fetched per row is that row's replies — once, when it is first opened.
   * ------------------------------------------------------------------ */

  /** The one flush the sheet is showing, or null. */
  const [openUri, setOpenUri] = useState<string | null>(null);
  /**
   * The row that is on its way shut.
   *
   * The collapse is a transition on grid-template-rows, and a transition needs
   * something to collapse — unmounting the panel in the same commit that starts
   * it leaves an empty wrapper and the drawer disappears instead of closing. So
   * the row that is leaving keeps its content for DRAWER_CLOSE_MS and then
   * loses it, which is also what keeps a zero-height panel's buttons out of the
   * tab order for the rest of the session.
   */
  const [closingUri, setClosingUri] = useState<string | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (closeTimer.current !== null) clearTimeout(closeTimer.current);
    },
    [],
  );

  /** Flush uri -> its thread, as this tab knows it. */
  const [replyThreads, setReplyThreads] = useState<Record<string, HydratedReply[]>>({});
  const [repliesLoading, setRepliesLoading] = useState<Record<string, boolean>>({});
  /** Flush uri -> who reacted to it, hydrated. Only ever filled for open rows. */
  const [reactors, setReactors] = useState<Record<string, HydratedReaction[]>>({});
  /** Rows whose thread has been asked for, so reopening one does not re-ask. */
  const repliesAsked = useRef<Set<string>>(new Set());

  /**
   * One row's thread and its reactors. The only per-row requests on this page,
   * and they are made when a sheet is opened rather than when a row is
   * rendered — the whole point of the at-rest counts is that a feed of 25 rows
   * costs the two batch calls above and nothing else.
   *
   * The reactions half is what tells the sheet *which* emoji a flush collected
   * and who left them. Both are things the batch counts alone cannot show,
   * which is why the sheet used to be able to say "3 reactions from 2 people"
   * and nothing whatever about the three. It is one indexed query on our own
   * database now — the Constellation walk and the PDS round trip per reactor
   * went with the consumer — so it is a request a deliberately-opened sheet can
   * afford, and it is CDN-cached for fifteen seconds on top of that.
   *
   * Shares the page's batch controller, so navigating away cancels it too.
   */
  const loadThread = useCallback(async (uri: string) => {
    const signal = batchAbort.current?.signal;
    setRepliesLoading((current) => ({ ...current, [uri]: true }));

    // Caught one by one rather than around the pair: one of these failing is a
    // sheet that says less, not a sheet that fails, and a rejection reaching
    // `Promise.all` would throw the good half away with the bad one.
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

    // Stored exactly as the route ordered it — pre-order depth-first, siblings
    // oldest first, orphans last. Sorting it here by createdAt or by depth
    // would flatten the thread and detach every nested reply from its parent.
    if (replyData && Array.isArray(replyData.replies)) {
      setReplyThreads((current) => ({ ...current, [uri]: replyData.replies ?? [] }));
    }

    if (reactionData && Array.isArray(reactionData.reactions)) {
      setReactors((current) => ({ ...current, [uri]: reactionData.reactions ?? [] }));
    }

    // Merged into the row's counts rather than passed separately, so the bar has
    // one source for every number it shows. The aggregate fields are left alone:
    // this route's `total` counts reaction records, and `reactors` — distinct
    // DIDs — it does not know at all.
    if (reactionData && Array.isArray(reactionData.byEmoji)) {
      const byEmoji = reactionData.byEmoji;
      setCounts((current) => {
        const held = current[uri];
        if (!held) return current;
        return { ...current, [uri]: { ...held, byEmoji } };
      });
    }

    // Neither failure is worth a banner over the whole feed — the thread shows
    // its empty state and the row still works. But the row is un-asked, so
    // closing the sheet and opening it again tries once more rather than showing
    // that empty state for the rest of the session.
    if (!replyData || !reactionData) repliesAsked.current.delete(uri);

    setRepliesLoading((current) => ({ ...current, [uri]: false }));
  }, []);

  /**
   * The flush the sheet is showing.
   *
   * `closingUri` is the fallback rather than a second state: the sheet animates
   * out over a couple of hundred milliseconds and a panel that emptied the frame
   * the reader tapped Close would flash blank on the way down.
   */
  const sheetUri = openUri ?? closingUri;
  // Searched over the rendered list rather than over `entries`, because a flush
  // written in this tab is openable before the index has returned it and is not
  // in `entries` yet — the sheet came up titled "Flush" with nothing in it.
  const sheetEntry = sheetUri
    ? visibleEntries.find(({ entry }) => entry.uri === sheetUri)?.entry ?? null
    : null;

  const toggleDrawer = (uri: string) => {
    const opening = openUri !== uri;
    const leaving = openUri;

    setOpenUri(opening ? uri : null);

    // Whichever row is being left — the one just closed, or the one bumped by
    // this one opening — is held mounted for the length of its collapse.
    if (leaving !== null) {
      // Its `ReactionBar` is about to be unmounted, and the viewer's own delta
      // would go with it, so the count takes ownership of it here. Done on the
      // way out rather than at the write: while that bar is still mounted the
      // two would add up to one reaction too many.
      settleReactionDelta(leaving);
      setClosingUri(leaving);
      if (closeTimer.current !== null) clearTimeout(closeTimer.current);
      closeTimer.current = setTimeout(() => {
        closeTimer.current = null;
        setClosingUri(null);
      }, DRAWER_CLOSE_MS);
    }

    if (!opening) return;
    if (repliesAsked.current.has(uri)) return;
    repliesAsked.current.add(uri);
    void loadThread(uri);
  };

  /**
   * Keep the at-rest count honest about a reply this tab just wrote.
   *
   * Only where a count already exists. An absent key means the batch route
   * could not answer for that flush, and writing one now would turn "we do not
   * know" into a confident number that happens to be 1.
   */
  const nudgeReplyCount = (uri: string, delta: number) => {
    setCounts((current) => {
      const row = current[uri];
      if (!row) return current;
      return {
        ...current,
        [uri]: { ...row, replies: Math.max(0, safeCount(row.replies) + delta) },
      };
    });
  };

  /**
   * Post a reply from inside the drawer, and show it immediately.
   *
   * Genuinely optimistic, unlike the reaction path above, because nothing here
   * derives a number from the index: the row is additive and a reply that
   * failed to send is simply never added. It rejects on failure so
   * `ReplyThread` can keep the draft in the box and explain — which is what it
   * does with SCOPE_UPGRADE_REQUIRED.
   *
   * There is no refetch afterwards. Constellation lags the firehose by seconds,
   * so a fetch fired now would answer without this reply in it and take the row
   * back off screen; the thread this tab holds is already correct, and it is
   * only re-read if the page is reloaded.
   */
  const handleReply = async (
    entry: FlushEntry,
    text: string,
    emoji: string | undefined,
    parent: StrongRef,
  ): Promise<void> => {
    if (!session) throw new Error('Please sign in to reply.');

    const { createReply } = await import('@/lib/api-client');
    const created = await createReply(session, {
      text,
      emoji,
      root: { uri: entry.uri, cid: entry.cid },
      parent,
    });

    // Pinned outside the updater: React may run an updater more than once per
    // dispatch (Strict Mode does exactly that), and a clock read in there would
    // be a different timestamp each time.
    const createdAt = new Date().toISOString();
    const authorDid = session.sub;

    setReplyThreads((current) => {
      const thread = current[entry.uri] ?? [];
      const parentRow = thread.find((reply) => reply.uri === parent.uri) ?? null;

      const optimistic: HydratedReply = {
        uri: created.uri,
        cid: created.cid,
        authorDid,
        // Left null rather than resolved: this page knows the viewer's DID and
        // not always their handle, and the "You" badge beside the row already
        // covers it. The fetched copy carries the verified handle.
        authorHandle: null,
        // Trimmed and sanitised, which is what `createReply` wrote and what the
        // replies route hands back — so the text does not change under the
        // reader if the thread is ever re-read.
        text: sanitizeText(text.trim()),
        // Through the same narrowing `createReply` applied on the way out.
        // ReplyThread offers no picker, so this is absent in practice; it is
        // here so the two cannot disagree if one ever appears.
        ...(emoji ? { emoji: toReactionEmoji(emoji) } : {}),
        rootUri: entry.uri,
        parentUri: parent.uri,
        createdAt,
        depth: parent.uri === entry.uri ? 0 : parentRow ? depthOf(parentRow) + 1 : 0,
      };

      return { ...current, [entry.uri]: insertReply(thread, optimistic) };
    });

    // The route counts direct replies to the flush, so only those move it.
    if (parent.uri === entry.uri) nudgeReplyCount(entry.uri, 1);
  };

  const handleDeleteReply = async (entry: FlushEntry, replyUri: string): Promise<void> => {
    if (!session) throw new Error('Please sign in to delete your reply.');

    const { deleteReply } = await import('@/lib/api-client');
    await deleteReply(session, replyUri);

    // Read before the updater rather than inside it: a functional updater does
    // not run during the dispatch — React defers it to the next render — so a
    // flag written in there would still be false on the line below.
    const removed = (replyThreads[entry.uri] ?? []).find((reply) => reply.uri === replyUri) ?? null;

    setReplyThreads((current) => {
      const thread = current[entry.uri];
      if (!thread) return current;
      const next = thread.filter((reply) => reply.uri !== replyUri);
      return next.length === thread.length ? current : { ...current, [entry.uri]: next };
    });

    // The route counts direct replies to the flush, so only those move it.
    if (removed && removed.parentUri === entry.uri) nudgeReplyCount(entry.uri, -1);
  };

  /**
   * How long until this account may flush again, in ms. 0 means "go ahead".
   *
   * Previously this returned a bare boolean and the caller printed the rule
   * back at the user twice; the timestamps needed to say "try again in N
   * minutes" were right here all along.
   */
  const rateLimitWaitMs = (): number => {
    const now = Date.now();
    const recent = [...pendingEntries, ...entries]
      .filter((entry) => entry.authorDid === did)
      .map((entry) => new Date(entry.createdAt).getTime())
      .filter((time) => time > now - RATE_LIMIT_WINDOW_MS)
      .sort((a, b) => a - b);

    if (recent.length < RATE_LIMIT_MAX) return 0;

    // The oldest flush still inside the window is the one that has to age out
    // before a slot frees up.
    const blocking = recent[recent.length - RATE_LIMIT_MAX];
    return Math.max(0, blocking + RATE_LIMIT_WINDOW_MS - now);
  };

  /**
   * Everything that must be true before a flush is written, as one check the
   * dialog can call. It lives here rather than in the composer because the
   * rate limit is derived from the feed, which the page holds.
   *
   * Returns the message to show, or null to go ahead.
   */
  const checkBeforePost = (text: string): string | null => {
    if (!session || !isAuthenticated) {
      return 'Please sign in to post a flush.';
    }

    // `violatesPostingRules`, not `containsBannedWords`: the write path is the
    // strict one. There is a person here who can rewrite the sentence, so it is
    // worth flagging profanity that the read path would only mask.
    if (text && violatesPostingRules(text)) {
      return 'Uh oh, looks like you have a potty mouth. Try flushing again, but go a bit easier on the language please... this is a semi-family-friendly restroom';
    }

    const wait = rateLimitWaitMs();
    if (wait > 0) {
      return `${RATE_LIMIT_MAX} flushes in half an hour is plenty. Any more and it\u2019s plunger territory. 🪠 Try again in ${formatWait(wait)}.`;
    }

    return null;
  };

  /**
   * Writes the flush and puts it on screen immediately.
   *
   * Throws on failure so the dialog can show the message and stay open with
   * what was typed intact; resolving is what tells it to close.
   */
  const handlePost = async (text: string, emoji: FlushEmoji): Promise<void> => {
    if (!session) throw new Error('Please sign in to post a flush.');

    const { createPost } = await import('@/lib/api-client');

    // Format status text to ensure it begins with "is"
    let formattedText = text.trim();
    if (!formattedText || formattedText === 'is') {
      formattedText = 'is flushing';
    } else if (!formattedText.toLowerCase().startsWith('is ')) {
      formattedText = `is ${formattedText}`;
    }

    // Pinned rather than left to the server so the optimistic row carries the
    // same timestamp the stored record will.
    const createdAt = new Date().toISOString();

    let result;
    try {
      result = await createPost(session, {
        text: formattedText,
        emoji,
        langs: ['en'],
        createdAt,
      });
    } catch (err) {
      console.error('Failed to post flush:', err);
      throw new Error(`Couldn\u2019t post that flush: ${errorMessage(err)}`);
    }

    // createPost hands back the created record's uri and cid, and the handle is
    // the one the auth context resolved for this session — so the row carries
    // everything a feed row needs, is drawn like every other row, and is
    // indistinguishable from the indexed copy that replaces it. The two
    // fallbacks are for a lookup that has not landed: a handle off an earlier
    // flush of the viewer's own, then the bare DID, which reads as "You" rather
    // than being printed. See `printableHandle`.
    const optimistic: FlushEntry = {
      id: result.data.uri,
      uri: result.data.uri,
      cid: result.data.cid,
      authorDid: session.sub,
      authorHandle:
        viewerHandle ??
        entries.find((entry) => entry.authorDid === session.sub)?.authorHandle ??
        session.sub,
      text: formattedText,
      emoji,
      createdAt,
    };

    // Written down before the row goes up, so the copy of this flush that comes
    // back down Jetstream in a second or two is recognised as already-landed
    // rather than announced as an arrival.
    ownWrites.current.add(optimistic.uri);

    // No success banner and no timers. The row is the confirmation: the dialog
    // closes as soon as this resolves and the flush is already on screen behind
    // it, where the old flow showed a banner, waited 2s, then waited another
    // 500ms and replaced the whole feed with a spinner.
    setPendingEntries((current) => [optimistic, ...current]);

    // And it lands the way any other flush lands. The row is drawn the instant
    // this resolves — under a composer that takes a moment to close — so
    // without the halo the sheet would slide away from a feed that looked
    // exactly as it did before, with the new row simply *there*. The halo runs
    // for four seconds, which outlasts the close.
    flagArrival(optimistic.uri);

    // Post-action, and only ever here: this is the moment somebody has just
    // done the thing the site is for, which is the one place an ask is worth
    // making twice. Whether it is actually shown is FirstFlushNote's business.
    setHasFlushed(true);
  };

  // Fetch the newest page of the feed.
  const fetchLatestEntries = async (forceRefresh = false) => {
    // First paint is the only time the list is allowed to disappear, because
    // there is nothing there to disappear.
    const isFirstLoad = entries.length === 0;
    if (isFirstLoad) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    setError(null);

    feedRequest.current?.abort();
    const controller = new AbortController();
    feedRequest.current = controller;
    latestFeedFetch.current = controller;

    try {
      // Timestamp bypasses the browser cache; refresh=true asks the API to skip
      // its own.
      const timestamp = Date.now();
      const url = forceRefresh
        ? `/api/bluesky/feed-simple?refresh=true&_t=${timestamp}`
        : `/api/bluesky/feed-simple?_t=${timestamp}`;

      const data = await fetchJson<{ entries?: FlushEntry[]; nextCursor?: string | null }>(url, {
        signal: controller.signal,
        noStore: true,
      });
      const received = data.entries ?? [];
      const receivedUris = new Set(received.map((entry) => entry.uri));
      // A fresh first page resets the walk; anything already loaded below it is
      // replaced by `setEntries(received)` a few lines down.
      setNextCursor(data.nextCursor ?? null);

      // Highlight rows that are new to this tab, but never one of our own
      // optimistic rows: it is already on screen and animating it in again
      // would read as posting twice.
      if (entries.length > 0) {
        const currentUris = new Set(entries.map((entry) => entry.uri));
        const pendingUris = new Set(pendingEntries.map((entry) => entry.uri));
        const arrivals = received.filter(
          (entry) => !currentUris.has(entry.uri) && !pendingUris.has(entry.uri),
        );

        if (arrivals.length > 0) {
          setNewEntryUris(new Set(arrivals.map((entry) => entry.uri)));
          setTimeout(() => setNewEntryUris(new Set()), 2000);
        }
      }

      setEntries(received);
      // Anything the server now knows about is no longer pending.
      setPendingEntries((current) =>
        current.filter((entry) => !receivedUris.has(entry.uri)),
      );
    } catch (err) {
      if (isAbortError(err)) return;
      console.error('Error fetching feed:', err);
      setError(errorMessage(err));
    } finally {
      // A refresh superseded by a newer refresh must not clear the flag that
      // newer one is still using.
      if (latestFeedFetch.current === controller) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  };

  // Append the next page of older entries.
  const loadOlderEntries = async () => {
    // The API hands out the cursor, so there is nothing to derive from the list
    // — which is what the old code did, and it had to skip live rows that have
    // no database id yet to do it. Null is the bottom of the feed.
    if (!nextCursor) return;

    setLoadingMore(true);
    setError(null);

    feedRequest.current?.abort();
    const controller = new AbortController();
    feedRequest.current = controller;
    latestOlderFetch.current = controller;

    try {
      const url = `/api/bluesky/feed-simple?before=${encodeURIComponent(nextCursor)}&_t=${Date.now()}`;
      const data = await fetchJson<{ entries?: FlushEntry[]; nextCursor?: string | null }>(url, {
        signal: controller.signal,
        noStore: true,
      });

      const older = data.entries ?? [];
      setNextCursor(data.nextCursor ?? null);
      if (older.length > 0) {
        // The list is never unmounted now, so the scroll position never moves
        // and the old save/restore around this append is gone.
        // De-duped by uri: a live arrival can already be holding a row this
        // page also returns, and keyset paging means that row is not skipped.
        setEntries((current) => {
          const held = new Set(current.map((entry) => entry.uri));
          return [...current, ...older.filter((entry) => !held.has(entry.uri))];
        });
      }
    } catch (err) {
      // This branch used to report an aborted request as a failure.
      if (isAbortError(err)) return;
      console.error('Error fetching older entries:', err);
      setError(errorMessage(err));
    } finally {
      if (latestOlderFetch.current === controller) {
        setLoadingMore(false);
      }
    }
  };

  const isOwnFlush = (authorDid: string) => {
    if (!session) return false;
    return session.sub === authorDid;
  };

  // True for the render in which the placeholder rows are replaced by real
  // ones. Read during render and written from an effect on purpose: an effect
  // runs after the paint, and by then the rows would already have started the
  // entrance this exists to swap out. Rows on screen during that render go
  // into settledUris and KEEP their marker on every later render — see the
  // note on .settleItem for why the class must never come back off.
  const settleFromSkeleton = !loading && !revealedRef.current;
  useEffect(() => {
    if (!loading) revealedRef.current = true;
  }, [loading]);
  const settledUris = useRef<Set<string>>(new Set());
  const isSettled = (uri: string) => {
    // A render-time ref write, safe because it is idempotent: re-rendering
    // (Strict Mode included) re-adds the same uris to the same Set.
    if (settleFromSkeleton) settledUris.current.add(uri);
    return settledUris.current.has(uri);
  };

  const feedStatus = loading
    ? 'Loading flushes'
    : refreshing
      ? 'Refreshing flushes'
      : loadingMore
        ? 'Loading older flushes'
        : '';

  return (
    <div className={styles.container}>
      {/* Live regions are rendered unconditionally: a region created at the same
          moment as its first message is usually not announced. */}
      <div role="alert">
        {actionError && <div className={styles.error}>{actionError}</div>}
      </div>
      <div aria-live="polite">
        {actionSuccess && <div className={styles.success}>{actionSuccess}</div>}
      </div>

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

      <ComposeFlushModal
        isOpen={composerOpen}
        onClose={() => setComposerOpen(false)}
        onPost={handlePost}
        checkBeforePost={checkBeforePost}
      />

      <header className={styles.header}>
        <div className={styles.headerContent}>
          <h1 className={styles.tagline}>
            The Internet&rsquo;s Bathroom
          </h1>
          <p className={styles.description}>
            Currently flushing? Tell the world.
          </p>
          {/* Two chips on one row: what the place is for, and what it is built
              on. They stack on a narrow phone and sit side by side from 768px.

              The stance line is the site's position in three words, and the
              only thing in the masthead that is neither a joke nor an ask. It
              is what makes the bar below it make sense to somebody who never
              clicks it. Still deliberately not a link: one of these two pills
              gets to be a target, and it is the one whose subject is a word
              nobody arrives already knowing.

              The flag is not decoration and is not hidden from assistive tech:
              it says who the line is about, which is the one thing three words
              of tracking-letterspaced copy leave to inference. Screen readers
              announce it as "transgender flag" ahead of the words, which is
              the sentence this pill has always meant. */}
          <div className={styles.stanceRow}>
            <p className={styles.allGender}>
              <span className={styles.allGenderFlag}>🏳️‍⚧️</span>
              <span>{ALL_GENDER_LINE}</span>
            </p>
            {/* Signing in asks for a Bluesky handle, which is a strange thing
                for a toilet website to want, and this is the shortest honest
                answer to why. It goes to /about, whose first section explains
                the protocol in three paragraphs of plain English, rather than
                out to atproto.com, which is documentation for people building
                on it and not for the person who just got here. */}
            <Link href="/about" className={styles.protocolChip}>
              <AtSign size={14} aria-hidden="true" className={styles.protocolMark} />
              <span>Built on the AT Protocol</span>
            </Link>
          </div>
          {/* The credit chip that sat here is on the About page now: it is a
              colophon, and a colophon between the tagline and the feed is one
              more thing to read past before anything happens. */}
        </div>

        {/* Where the global flush counter used to sit. The counter was a fact
            about the site; this is why the site is asking for anything, which
            is worth more of the one slot the masthead has. /stats still
            carries the total.

            Outside .headerContent, which is held to a 34ch measure sized for
            the tagline — about 270px on a phone, which is a fine width for
            three words and a cramped one for a bar with a number at each end.
            It is a sibling instead, so it takes its own measure. */}
        {/* `donorsHref` is what puts the donor row at the foot of the card —
            inside it, rather than under it on the page ground. See the prop's
            own note; the full list it links to is a section on /donate. */}
        <FundraiserBar href="/donate" donorsHref="/donate#donors" />
      </header>

      {/* One column on phones and tablets; a sticky composer rail beside the
          feed from 1080px up. */}
      <div className={styles.columns}>

        {/* Composer. It used to be an accordion behind a toggle, which cost a tap
            before anyone could see the emoji reel and left ~30 controls in the
            tab order while collapsed; it is a permanent card now. Signed out gets
            a prompt rather than nothing, so signing in does not shove the feed
            down the page. Nothing renders while the OAuth session is still being
            restored, which would otherwise flash "log in" at someone who is
            already logged in. */}
        {/* The composer is a dialog, opened from here. It used to be a card in
            the flow, which meant the page's height moved with it — a validation
            message or a restoring session pushed the feed down under the
            reader's thumb. Nothing renders while the OAuth session is still
            being restored, which would otherwise flash "log in" at someone who
            is already signed in. */}
        <div className={styles.composerSlot}>
          {authLoading ? null : isAuthenticated ? (
            <button
              type="button"
              className={styles.composeTrigger}
              onClick={() => setComposerOpen(true)}
            >
              <span className={styles.composeTriggerEmoji} aria-hidden="true">
                🚽
              </span>
              {/* One word, and the app's own verb. "Post a flush" is still the
                  dialog's heading, where there is room to explain what the
                  button opens; on the button itself, beside a toilet, the noun
                  and the article were doing nothing the emoji and the page had
                  not already said. */}
              Flush
            </button>
          ) : (
            // The same shape as the compose trigger it stands in for — one
            // full-width pill, same height, same slot — so signing in swaps the
            // label rather than rearranging the top of the page. It used to be
            // a prompt reading "Got something to flush?" beside a small Log in
            // pill, which asked a question nobody needed answering to find the
            // button.
            <Link href="/login" className={styles.signedOutButton}>
              <LogIn size={20} aria-hidden="true" />
              Sign In
            </Link>
          )}
        </div>

        {/* The one-time line, between the composer and the feed. It renders
            nothing at all unless a flush has just been posted and this device
            has never been shown it — so on nearly every visit this is an empty
            fragment and the feed sits exactly where it always does. */}
        <FirstFlushNote show={hasFlushed} />

        {/* Feed Section */}
        <div className={styles.feedSection}>

          <div className={styles.feedHeader}>
            <div className={styles.feedHeaderLeft}>
              <h2>Recent Flushes</h2>
            </div>
            {/* The Refresh button is gone: flushes arrive on their own now. It
                stays available as a fallback while the socket is down, because a
                feed with no way to update is worse than a button. */}
            {streamStatus === 'live' ? (
              <p className={styles.liveIndicator}>
                <span className={styles.liveDot} aria-hidden="true" />
                Live
              </p>
            ) : (
              <button
                onClick={() => fetchLatestEntries(true)}
                className={styles.refreshButton}
                disabled={loading || refreshing}
              >
                {refreshing && <span className={styles.buttonSpinner} aria-hidden="true" />}
                {refreshing ? 'Refreshing...' : 'Refresh'}
              </button>
            )}
          </div>

          <div role="alert">
            {error && <div className={styles.error}>{error}</div>}
          </div>
          <div className={styles.visuallyHidden} aria-live="polite">
            {feedStatus}
          </div>

          {loading ? (
            <div className={styles.feedList}>
              {Array.from({ length: SKELETON_ROWS }, (_, i) => (
                <FeedRowSkeleton key={i} />
              ))}
            </div>
          ) : (
            <div className={styles.feedList}>
              {feedRows.length > 0 ? (
                <>
                  {feedRows.map((row) => {
                    // A donation carries none of what follows — no author, no
                    // emoji, no at:// URI, nothing to count or open — so it
                    // returns before any of it. Keyed by the upstream donation
                    // id, which is stable across polls.
                    if (row.kind === 'donation') {
                      return (
                        <DonationRow
                          key={`donation-${row.donation.id}`}
                          donation={row.donation}
                        />
                      );
                    }

                    // `pending` is now only about the index: the record itself
                    // exists on the author's PDS either way, so nothing below
                    // holds a control back on it. What it does gate is the two
                    // things the index is the only source of — the reaction
                    // counts and the ordinal behind the milestone sticker — and
                    // those are simply absent until it has them.
                    const { entry } = row;

                    // All of this is a lookup in a map the batch effects above
                    // filled. Nothing here fetches.
                    const relative = formatRelativeTime(entry.createdAt);
                    const permalink = permalinkFor(entry);
                    const handle = printableHandle(entry);
                    // null is "not counted yet", which is what the drawer's
                    // ReactionBar renders a placeholder for, and what keeps the
                    // at-rest line below silent rather than printing a nought
                    // we were never told. An absent key stays absent.
                    const rowCounts = counts[entry.uri] ?? null;
                    // The index's number plus whatever the viewer has done to
                    // this row since, which is how the line stays level with the
                    // drawer's own total instead of sitting one behind it. Only
                    // where there is a number to add to: on a row the batch
                    // route could not answer for, a lone reaction of the
                    // viewer's own would print as the whole truth.
                    const reactions = rowCounts
                      ? Math.max(
                          0,
                          safeCount(rowCounts.reactions) + (reactionDelta[entry.uri] ?? 0),
                        )
                      : 0;
                    const replies = safeCount(rowCounts?.replies);
                    // One number for the at-rest line. From outside the row the
                    // two are the same fact — somebody answered — and the drawer
                    // is where they come apart again. The trigger's accessible
                    // name still names them separately, because a reader who
                    // cannot see the drawer is the one who most needs to know
                    // what is in it before opening it.
                    const engagement = reactions + replies;
                    const ordinal = ordinals[entry.uri];
                    const milestone =
                      typeof ordinal === 'number' ? milestoneFor(ordinal) : null;

                    // Where the sticker lands and how far it leans, hashed from
                    // the flush's own URI by the same FNV-1a the emoji wells
                    // use. Not the row's index: the feed prepends live
                    // arrivals, and a placement keyed to position would slide
                    // every sticker on screen into a new corner each time
                    // somebody flushed.
                    const sticker = milestone ? stickerPlacementFor(entry.uri) : null;

                    // Their author gave to the fundraiser and asked to be
                    // credited for it — see lib/donors. Unlike the milestone
                    // this is a fact about the person rather than about the
                    // flush, so it is on every row they write, and it is drawn
                    // from a set fetched once for the whole page rather than
                    // from anything per-row.
                    //
                    // Placed clear of the milestone's edge rather than
                    // scattered independently: a donor's hundredth flush wears
                    // both, and two labels drawn from the same five slots land
                    // on top of each other about a third of the time.
                    const donorSticker = donors.dids.has(entry.authorDid)
                      ? secondStickerPlacementFor(entry.uri, sticker)
                      : null;

                    // The viewer's own reaction on this row, as they believe it
                    // to be. It is what the swipe reads to know which way the
                    // next one goes, and what the row prints beside its count.
                    const mine = viewerEmoji(entry.uri);

                    const isOpen = openUri === entry.uri;

                    // The card, and the horizontal gesture on it: left hands
                    // them a square, right hands them a plunger. A shortcut to
                    // the reaction bar in the sheet rather than a replacement —
                    // the bar is still the only route a keyboard can take, and
                    // nothing this adds is in the accessibility tree. Inert only
                    // while signed out: a reaction is a record pointing at this
                    // flush's uri and cid, both of which exist from the moment
                    // the write comes back.
                    return (
                      <SwipeToReact
                        key={entry.uri}
                        disabled={!isAuthenticated}
                        // What the viewer believes, not what is on record: a
                        // second swipe the same way has to take back the
                        // reaction the first one just made, whether or not the
                        // PDS has answered for it yet.
                        currentEmoji={mine}
                        // Only one row ever demonstrates the gesture, and only
                        // once per device — SwipeToReact owns the "once" and
                        // every other condition. See `hintUri` for which row.
                        hint={entry.uri === hintUri}
                        onReact={(emoji) => handleReact(entry, emoji)}
                        onUnreact={() => handleUnreact(entry)}
                        className={`${styles.feedItem} ${
                          isSettled(entry.uri) ? styles.settleItem : ''
                        } ${milestone ? styles.milestoneItem : ''} ${
                          newEntryUris.has(entry.uri) ? styles.newFeedItem : ''
                        } ${dropletUris.has(entry.uri) ? styles.dropletItem : ''} ${
                          isOpen ? styles.openItem : ''
                        }`}
                      >
                        <div className={styles.rowHead}>
                          {/* The milestone, stuck on the card rather than lined
                              up inside it: a sticker overhanging the edge at a
                              few degrees off square. Inert — the label is
                              already legible, so there is no tooltip to reach
                              and nothing here should intercept the row's own
                              tap.

                              Inside the head, and that is load-bearing: the head
                              is the flush, whereas the card is the flush plus
                              whatever the drawer is showing. Positioned against
                              the card, three of the five slots would drift off
                              the thing they label the moment the row was opened.
                              The stylesheet adds the row's padding back on so
                              the overhang still clears the card's edge. */}
                          {sticker && milestone && (
                            <span
                              className={styles.sticker}
                              data-slot={sticker.slot}
                              style={
                                { '--sticker-tilt': `${sticker.rotation}deg` } as CSSProperties
                              }
                            >
                              <span aria-hidden="true" className={styles.stickerEmoji}>
                                {milestone.emoji}
                              </span>
                              <span className={styles.visuallyHidden}>This was their </span>
                              {milestone.label}
                            </span>
                          )}

                          {/* The donor sticker, on the same terms: stuck on,
                              inert, and hanging off whichever edge the
                              milestone left free. The visible word is "donor"
                              and the announced sentence names who is saying it
                              — a bare "donor" read out of a feed row would be
                              a platform asserting a fact, and this is one
                              account saying something about another. */}
                          {donorSticker && (
                            <span
                              className={`${styles.sticker} ${styles.donorSticker}`}
                              data-slot={donorSticker.slot}
                              style={
                                {
                                  '--sticker-tilt': `${donorSticker.rotation}deg`,
                                } as CSSProperties
                              }
                            >
                              <span aria-hidden="true" className={styles.stickerEmoji}>
                                {DONOR_EMOJI}
                              </span>
                              <span aria-hidden="true">{DONOR_STICKER_LABEL}</span>
                              <span className={styles.visuallyHidden}>
                                {DONOR_BADGE_TITLE}
                              </span>
                            </span>
                          )}

                          {/* The row's tap target, and a real button rather than
                              a handler on the card: it needs a name, a state and
                              Enter/Space, all of which a <button> has already.
                              It is stretched over the head of the card by a
                              pseudo-element's worth of absolute positioning, so
                              the handle, the timestamp and the edit control can
                              sit on top of it and keep their own targets. */}
                          <button
                            type="button"
                            className={styles.rowToggle}
                            // aria-haspopup rather than aria-controls: what
                            // this opens is a modal sheet in the top layer,
                            // not a region inside the row, and there is no id
                            // in this subtree for aria-controls to point at.
                            // aria-expanded still carries whether it is up.
                            aria-haspopup="dialog"
                            aria-expanded={isOpen}
                            onClick={() => toggleDrawer(entry.uri)}
                          >
                            <span className={styles.visuallyHidden}>
                              {engagementLabel(entry, reactions, replies, mine)}
                            </span>
                          </button>

                          <div className={styles.content}>
                            <div className={styles.contentLeft}>
                              <span className={styles.emoji} data-tone={toneFor(entry.uri)}>
                                {entry.emoji}
                              </span>
                              {handle ? (
                                <Link
                                  href={`/profile/${handle}`}
                                  className={styles.authorLink}
                                >
                                  @{handle}
                                </Link>
                              ) : (
                                // Nothing nameable: either the worker could not
                                // resolve this author and wrote 'unknown', or
                                // the viewer's own handle has not landed yet on
                                // a flush they wrote a second ago. Their own row
                                // says "You", which is true and is a name;
                                // anyone else's prints what the row carries.
                                // Not a link either way — /profile/unknown is
                                // the same guaranteed 404 that keeps these rows
                                // off a permalink, see `permalinkFor`.
                                <span className={styles.authorSelf}>
                                  {isOwnFlush(entry.authorDid)
                                    ? 'You'
                                    : `@${entry.authorHandle || 'unknown'}`}
                                </span>
                              )}
                              <span className={styles.text}>{displayText(entry)}</span>
                            </div>
                            <div className={styles.contentRight}>
                              {/* Time on top, engagement under it — a column,
                                  not a strip. Horizontally these three sat in
                                  the way of the flush text, which is the thing
                                  that ellipses on a phone, and the timestamp
                                  moved left and right down the feed depending on
                                  whether the row above had been reacted to.
                                  Stacked, they pair with the two lines on the
                                  left: handle beside time, flush beside counts,
                                  in height the row was already spending. */}
                              <div className={styles.meta}>
                                {permalink ? (
                                  // The timestamp is the way in to the flush's own
                                  // page. Its own label rather than the bare "4m
                                  // ago" the eye reads: a link announced as a
                                  // duration says nothing about where it goes.
                                  <Link
                                    href={permalink}
                                    className={styles.timestampLink}
                                    aria-label={`Open this flush, posted ${relative}`}
                                  >
                                    <time dateTime={entry.createdAt}>{relative}</time>
                                  </Link>
                                ) : (
                                  <span className={styles.timestamp}>{relative}</span>
                                )}
                                {/* What the row says about itself at rest, and
                                    nothing at all when there is nothing to say.
                                    Words rather than glyphs: 🚽 and 💬 were two
                                    more emoji on a row that already leads with
                                    one 44px emoji, and they were the loudest
                                    quiet thing in the card. aria-hidden because
                                    the drawer trigger's name already carries the
                                    numbers, in more detail than this line.

                                    The one glyph that earns its place here is
                                    the viewer's own reaction, and it earns it by
                                    being the only lasting proof a swipe landed:
                                    everything else the gesture does is over in
                                    under a second, and a count that goes from
                                    nothing to "1 reaction" does not say whose.
                                    It appears the instant the swipe releases —
                                    see `pendingReactions` — so the row has
                                    answered before the write is halfway out.

                                    Shown even where the count is silent. An
                                    absent count means the batch route could not
                                    answer for this flush, which is not a reason
                                    to keep from somebody that they reacted. */}
                                {(engagement > 0 || mine) && (
                                  <span
                                    className={styles.counts}
                                    data-mine={mine ? '' : undefined}
                                    aria-hidden="true"
                                  >
                                    {mine && (
                                      // Keyed on the glyph, so swapping one
                                      // reaction for another remounts it and the
                                      // stamp plays again. Without the key React
                                      // swaps the text in place and the change
                                      // happens with no motion at all, which on a
                                      // 16px emoji is easy to miss entirely.
                                      <span key={mine} className={styles.mineGlyph}>
                                        {mine}
                                      </span>
                                    )}
                                    {engagement > 0 && (
                                      <>
                                        {engagement.toLocaleString('en-US')}{' '}
                                        {engagement === 1 ? 'reaction' : 'reactions'}
                                      </>
                                    )}
                                  </span>
                                )}
                              </div>
                              {isOwnFlush(entry.authorDid) && isAuthenticated && (
                                <button
                                  className={styles.editButton}
                                  onClick={() => setEditingFlush(entry)}
                                  aria-label="Edit flush"
                                  title="Edit or delete this flush"
                                >
                                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                                  </svg>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>

                      </SwipeToReact>
                    );
                  })}

                  {/* Two conditions, answering two different questions.
                      `entries.length` because `feedRows` can be non-empty on
                      donations alone — the index being unreachable is exactly
                      when that happens — and there is nothing to page back
                      from. `nextCursor` because the API hands one out until
                      the bottom of the feed, and null means there is nothing
                      further to walk to. */}
                  {entries.length > 0 && (
                  <button
                    className={styles.loadMoreButton}
                    onClick={loadOlderEntries}
                    disabled={loadingMore || refreshing || !nextCursor}
                    hidden={!nextCursor}
                  >
                    {loadingMore && (
                      <span className={styles.buttonSpinner} aria-hidden="true" />
                    )}
                    {loadingMore ? 'Loading older flushes...' : 'Load older flushes'}
                    {!loadingMore && (
                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="7 13 12 18 17 13"></polyline>
                        <polyline points="7 6 12 11 17 6"></polyline>
                      </svg>
                    )}
                  </button>
                  )}
                </>
              ) : (
                <div className={styles.emptyState}>
                  <p>The bowl is empty. Nobody has flushed recently.</p>
                  {/* No "above" in the copy below: from 1080px the composer is
                      a rail to the left of this feed, not a card over it. */}
                  {isAuthenticated ? (
                    <p>Be the first. Post a flush.</p>
                  ) : (
                    <p>
                      <Link href="/login">Log in</Link> and be the first to flush.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

      </div>

      {/* One sheet for the whole feed rather than a panel per row.
          `sheetEntry` follows `closingUri` past the close so the panel still
          has a flush in it while it animates out — the same reason the drawer
          used to stay mounted through its collapse. */}
      <FlushSheet
        isOpen={openUri !== null}
        onClose={() => {
          if (openUri !== null) toggleDrawer(openUri);
        }}
        flush={
          sheetEntry
            ? {
                emoji: sheetEntry.emoji,
                author: isOwnFlush(sheetEntry.authorDid) ? 'You' : sheetEntry.authorHandle,
                text: displayText(sheetEntry),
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
            replies={replyThreads[sheetEntry.uri] ?? []}
            loading={repliesLoading[sheetEntry.uri] ?? false}
            signedIn={isAuthenticated}
            viewerDid={did ?? null}
            myReactionUri={myReactions[sheetEntry.uri]?.uri ?? null}
            myEmoji={myReactions[sheetEntry.uri]?.emoji ?? null}
            onReact={(emoji) => handleReact(sheetEntry, emoji)}
            onUnreact={() => handleUnreact(sheetEntry)}
            onReply={(text, emoji, parent) => handleReply(sheetEntry, text, emoji, parent)}
            onDeleteReply={(replyUri) => handleDeleteReply(sheetEntry, replyUri)}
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
