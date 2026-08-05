'use client';

/**
 * The interactive half of a flush's permalink.
 *
 * The record itself is resolved on the server (see `page.tsx`) and arrives as
 * props, so this component's whole job is the things that need a session or a
 * network round trip: the counts, the thread, the viewer's own reaction, and
 * the writes that change them.
 *
 * **Everything here is designed around one fact: Constellation lags the
 * firehose by seconds.** A reaction or a reply written from this page will not
 * be in the next counts fetch, and may not be in the one after that. So no
 * piece of state that the viewer just changed is ever derived from the index —
 * it is held locally and merged over whatever the index says. Concretely:
 *
 *  - `myReaction` comes from the viewer's own PDS (`listMyReactions`) and from
 *    their own writes, never from a count. `ReactionBar` turns that into a
 *    signed delta against the total that was true when they acted, and drops
 *    the delta only once the index has moved past it.
 *  - `ownReplies` holds replies written this session until a fetch contains
 *    them; `removedReplies` holds deleted ones until a fetch stops containing
 *    them. The merge below runs in both directions so the thread never shows a
 *    reply reappearing after it was deleted, or a reply vanishing after it was
 *    posted.
 *  - A counts fetch that answers nothing never overwrites numbers already on
 *    screen. An unreadable index is not "zero". The same applies to `reactors`,
 *    the hydrated list behind the "who reacted" line: an outage returns an empty
 *    array, and writing that over names already on screen would read as everyone
 *    un-reacting at once.
 *
 * What it renders below the flush is `EngagementDrawer` — the same component the
 * feed expands inside a row when you tap it, with no wrapper and no height
 * animation, because a permalink IS that expanded state. Somebody who opens a
 * row and then follows its timestamp here lands on the panel they were already
 * looking at.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import EngagementDrawer from '@/components/EngagementDrawer';
import { useAuth } from '@/lib/auth-context';
import { sanitizeText } from '@/lib/content-filter';
import { toneFor } from '@/lib/emoji-tone';
import { errorMessage, fetchJson, isAbortError } from '@/lib/fetch-json';
import { DONOR_BADGE_TITLE, DONOR_EMOJI, DONOR_STICKER_LABEL } from '@/lib/donors';
import { formatOrdinal, milestoneFor } from '@/lib/milestones';
import { toReactionEmoji } from '@/lib/reaction-emoji';
import { secondStickerPlacementFor, stickerPlacementFor } from '@/lib/sticker-placement';
import { useDonors } from '@/lib/useDonors';
import { formatRelativeTime } from '@/lib/time-utils';
import type { CSSProperties } from 'react';
import type { ReactionEmoji } from '@/lib/reaction-emoji';
import type {
  HydratedReaction,
  HydratedReply,
  InteractionCounts,
  StrongRef,
} from '@/lib/types/interactions';
import styles from './flush.module.css';

/** Everything `page.tsx` resolved about the flush, ready to render. */
export interface FlushPageFlush {
  /** `at://<did>/im.flushing.right.now/<rkey>`. */
  uri: string;
  authorDid: string;
  /** `@alice`, or the bare DID when no handle verified bidirectionally. */
  authorLabel: string;
  profileHref: string;
  /** The canonical path for this flush, which is what "copy link" copies. */
  permalinkPath: string;
  text: string;
  emoji: string;
  /** ISO 8601, or null when the stored timestamp was not usable. */
  createdAt: string | null;
}

interface FlushPageClientProps {
  flush: FlushPageFlush;
  /** The subject of every reaction and the root of every reply on this page. */
  subject: StrongRef;
}

/** How long "Link copied" stays on the button. */
const COPY_FEEDBACK_MS = 2500;

/** Pinned to en-US and UTC — the same date the OG card prints, by the same rule. */
const DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

type CopyState = 'idle' | 'copied' | 'failed';

/** What `/api/flush/interactions` answers. Counts only; `byEmoji` is empty. */
interface InteractionsResponse {
  interactions?: Record<string, InteractionCounts>;
  indexAvailable?: boolean;
}

/**
 * What `/api/flush/reactions` answers. This route is the only one that hydrates
 * each reaction from its author's repo, so it is the only source of a per-emoji
 * tally — which is what `ReactionBar`'s full mode lays the eight counts out
 * from — and the only source of the reactors themselves, which is what
 * `EngagementDrawer` turns into "🚽 you, @dame.is and 4 others". A feed row does
 * not pay that cost and gets `byEmoji: []` and no names at all.
 */
interface ReactionsResponse {
  reactions?: HydratedReaction[];
  byEmoji?: { emoji: string; count: number }[];
  total?: number;
  indexAvailable?: boolean;
}

interface RepliesResponse {
  replies?: HydratedReply[];
  indexAvailable?: boolean;
}

interface OrdinalsResponse {
  ordinals?: Record<string, number>;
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
 * immediately followed by its own subtree — and that order is rendered as it
 * stands. A locally-held reply appended to the end of that array would be
 * correct for a top-level reply and wrong for a nested one, which would appear
 * at the bottom of the thread indented under a stranger. So it goes in directly
 * after its parent's subtree: walk forward from the parent while the rows are
 * deeper than it, and insert at the first row that is not.
 *
 * A parent that is not in the list (deleted, or past the fetch limit) falls back
 * to the end, which is where an orphan lands on the server too.
 */
function insertReply(list: readonly HydratedReply[], reply: HydratedReply): HydratedReply[] {
  const parentIndex = list.findIndex((row) => row.uri === reply.parentUri);
  if (parentIndex === -1) return [...list, reply];

  const parentDepth = depthOf(list[parentIndex]);
  let at = parentIndex + 1;
  while (at < list.length && depthOf(list[at]) > parentDepth) at += 1;

  return [...list.slice(0, at), reply, ...list.slice(at)];
}

export default function FlushPageClient({ flush, subject }: FlushPageClientProps) {
  const { session } = useAuth();
  const signedIn = session !== null;
  const viewerDid = session?.sub ?? null;
  const uri = flush.uri;

  /** Everybody marked as a fundraiser donor; see lib/useDonors. */
  const donors = useDonors();

  const [counts, setCounts] = useState<InteractionCounts | null>(null);
  const [countsUnavailable, setCountsUnavailable] = useState(false);
  const [ordinal, setOrdinal] = useState<number | null>(null);
  /** Who reacted, hydrated from their own repos; the "who reacted" line's input. */
  const [reactors, setReactors] = useState<HydratedReaction[]>([]);

  const [fetchedReplies, setFetchedReplies] = useState<HydratedReply[]>([]);
  const [repliesLoading, setRepliesLoading] = useState(true);
  const [repliesUnavailable, setRepliesUnavailable] = useState(false);
  /** Replies written from this tab that the index has not caught up with yet. */
  const [ownReplies, setOwnReplies] = useState<HydratedReply[]>([]);
  /** Replies deleted from this tab that the index is still returning. */
  const [removedReplies, setRemovedReplies] = useState<string[]>([]);

  const [myReaction, setMyReaction] = useState<{ uri: string; emoji: string } | null>(null);
  const [reactionError, setReactionError] = useState<string | null>(null);

  const [relativeTime, setRelativeTime] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * One controller for every request this mount makes, so leaving the page
   * cancels whatever is still in flight.
   *
   * Declared before the effects that use it: React runs effects in declaration
   * order, so this has already assigned `abortRef.current` by the time the
   * loaders below run — on the first mount and on Strict Mode's second one.
   */
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    return () => {
      controller.abort();
      abortRef.current = null;
    };
  }, []);

  /**
   * Counts the writes this tab has made, so a slow read cannot land on top of
   * one. `listMyReactions` is a multi-page walk of the viewer's repo and can
   * easily still be in flight when they react; without this, its answer — taken
   * before the reaction existed — would arrive afterwards and unpress the
   * button they just pressed.
   */
  const writeCount = useRef(0);

  /* ---------------------------------------------------------------------
   * Reads
   * ------------------------------------------------------------------ */

  /**
   * Both halves of the reaction picture, in one pass.
   *
   * `/api/flush/interactions` is the cheap count route and is the source of
   * `reactions`, `reactors` and `replies`; `/api/flush/reactions` hydrates each
   * reaction from its author's PDS and is the only source of `byEmoji`, which
   * is what full-mode `ReactionBar` puts under each of the eight. They are
   * fetched together because a page that showed a total and then, a beat later,
   * the eight tallies underneath it would move twice for one piece of news.
   *
   * Note the query shapes differ across the app and neither is hidden behind a
   * wrapper: `interactions` takes `uri` **repeated**, `ordinals` below takes one
   * comma-separated `uris`. Getting them the wrong way round is a 400.
   */
  const loadCounts = useCallback(async () => {
    const signal = abortRef.current?.signal;

    const countParams = new URLSearchParams();
    countParams.append('uri', uri);
    const reactionParams = new URLSearchParams();
    reactionParams.set('uri', uri);

    const [batch, hydrated] = await Promise.all([
      fetchJson<InteractionsResponse>(`/api/flush/interactions?${countParams.toString()}`, {
        signal,
      }).catch((err: unknown) => {
        if (!isAbortError(err)) console.error('Failed to load interaction counts:', err);
        return null;
      }),
      fetchJson<ReactionsResponse>(`/api/flush/reactions?${reactionParams.toString()}`, {
        signal,
      }).catch((err: unknown) => {
        if (!isAbortError(err)) console.error('Failed to load reactions:', err);
        return null;
      }),
    ]);

    if (signal?.aborted) return;

    const row = batch?.interactions?.[uri] ?? null;
    const perEmoji = Array.isArray(hydrated?.byEmoji) ? hydrated?.byEmoji : null;
    const hydratedTotal = typeof hydrated?.total === 'number' ? hydrated.total : null;

    // Gated on `indexAvailable`, not merely on the array being an array: the
    // route answers `{ reactions: [], indexAvailable: false }` when Constellation
    // is unreachable, and writing that over a list already on screen would read
    // as every reactor withdrawing at once. `EngagementDrawer` reconciles the
    // rest — it names the viewer from their own reaction rather than from this
    // list, and takes the larger of the names it has and the count the index
    // gave, so the sentence never lags behind a reaction the viewer just made.
    if (hydrated?.indexAvailable === true && Array.isArray(hydrated.reactions)) {
      setReactors(hydrated.reactions);
    }

    // A URI absent from `interactions` means the index could not answer for it,
    // not that it has no reactions. If neither route could answer, the honest
    // move is to leave whatever is on screen alone and say why underneath —
    // blanking real numbers back to a skeleton, or writing a confident zero over
    // them, are both worse than a stale count.
    const answered = row !== null || hydrated?.indexAvailable === true;
    setCountsUnavailable(!answered);
    if (!answered) return;

    setCounts((prev) => ({
      reactions: row?.reactions ?? hydratedTotal ?? prev?.reactions ?? 0,
      // Distinct DIDs, which only the batch route counts. Falling back to the
      // previous value rather than to the total: ReactionBar drops the "from N
      // people" clause at 0 instead of claiming nobody reacted.
      reactors: row?.reactors ?? prev?.reactors ?? 0,
      replies: row?.replies ?? prev?.replies ?? 0,
      byEmoji: perEmoji ?? prev?.byEmoji ?? [],
    }));
  }, [uri]);

  useEffect(() => {
    void loadCounts();
  }, [loadCounts]);

  const loadReplies = useCallback(async () => {
    const signal = abortRef.current?.signal;
    try {
      const data = await fetchJson<RepliesResponse>(
        `/api/flush/replies?uri=${encodeURIComponent(uri)}`,
        { signal },
      );
      if (signal?.aborted) return;

      // Stored exactly as the route ordered it — pre-order depth-first, siblings
      // oldest first, orphans last. Sorting it here by `createdAt` or by `depth`
      // would flatten the thread and detach every nested reply from its parent.
      const rows = Array.isArray(data.replies) ? data.replies : [];
      setFetchedReplies(rows);
      setRepliesUnavailable(data.indexAvailable === false);

      // Anything of ours the index has caught up with stops being held locally,
      // so the merge below has less to do and the two copies cannot diverge.
      const known = new Set(rows.map((row) => row.uri));
      setOwnReplies((current) => {
        const next = current.filter((reply) => !known.has(reply.uri));
        return next.length === current.length ? current : next;
      });
      // Same for a deletion: once the index has stopped returning it, there is
      // nothing left to suppress.
      setRemovedReplies((current) => {
        const next = current.filter((removed) => known.has(removed));
        return next.length === current.length ? current : next;
      });
    } catch (err) {
      if (isAbortError(err)) return;
      console.error('Failed to load replies:', err);
      setRepliesUnavailable(true);
    } finally {
      // Not on an abort: Strict Mode tears this effect down and rebuilds it, and
      // clearing the loading flag for the cancelled first pass would swap the
      // skeletons for "No replies yet" until the second one landed.
      if (!signal?.aborted) setRepliesLoading(false);
    }
  }, [uri]);

  useEffect(() => {
    void loadReplies();
  }, [loadReplies]);

  /** The flush's place in its author's own history. One shot; it cannot move. */
  useEffect(() => {
    const signal = abortRef.current?.signal;
    const params = new URLSearchParams();
    // One comma-separated `uris`, not a repeated `uri` — the opposite of the
    // interactions route above.
    params.set('uris', uri);

    void fetchJson<OrdinalsResponse>(`/api/flushes/ordinals?${params.toString()}`, { signal })
      .then((data) => {
        const value = data.ordinals?.[uri];
        // Unlike the two interaction routes this one can answer 500, which
        // `fetchJson` throws on; a missing ordinal simply renders no line.
        if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
          setOrdinal(value);
        }
      })
      .catch((err: unknown) => {
        if (!isAbortError(err)) console.error('Failed to load the flush ordinal:', err);
      });
  }, [uri]);

  /**
   * What the viewer has already reacted with, read from their own repo.
   *
   * Not from Constellation: straight after reacting the backlink index still
   * reports nothing, and a button that unpresses itself a second after being
   * pressed is the exact failure this page is built to avoid. The user's own PDS
   * is authoritative and immediate.
   */
  useEffect(() => {
    if (!session) {
      setMyReaction(null);
      return;
    }

    let cancelled = false;
    const writesAtStart = writeCount.current;

    void (async () => {
      try {
        const { listMyReactions } = await import('@/lib/api-client');
        const mine = await listMyReactions(session);
        // A write landed while this was in flight, so this answer predates it.
        if (cancelled || writeCount.current !== writesAtStart) return;

        // Nothing stops a repo holding two reactions to the same flush, and
        // listRecords is not ordered by anything useful here, so the most recent
        // wins rather than whichever page it arrived on.
        let newest: HydratedReaction | null = null;
        for (const reaction of mine) {
          if (reaction.subjectUri !== uri) continue;
          if (newest && newest.createdAt >= reaction.createdAt) continue;
          newest = reaction;
        }
        setMyReaction(newest ? { uri: newest.uri, emoji: newest.emoji } : null);
      } catch (err) {
        // Signed in but unreadable: the bar renders as "not reacted", which is
        // recoverable — reacting again just writes another record.
        console.error('Failed to read your existing reactions:', err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [session, uri]);

  /**
   * The relative time is filled in after mount, never during SSR.
   *
   * `formatRelativeTime` reads the clock, and this page is cached for a minute
   * (`revalidate = 60`), so the string baked into the HTML and the string React
   * computes while hydrating are routinely different — a mismatch React
   * recovers from by throwing the server markup away. The absolute date beside
   * it is pinned to UTC and is identical in both passes, so the byline is never
   * empty while this resolves.
   */
  useEffect(() => {
    setRelativeTime(flush.createdAt ? formatRelativeTime(flush.createdAt) : null);
  }, [flush.createdAt]);

  useEffect(
    () => () => {
      if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    },
    [],
  );

  /* ---------------------------------------------------------------------
   * Writes
   * ------------------------------------------------------------------ */

  /**
   * React, or swap the reaction already there.
   *
   * The local state is committed *after* the PDS acknowledges the write, and
   * that is the optimism, not the absence of it. `ReactionBar` reads the change
   * as a signed delta against the total that was true at that moment and keeps
   * applying it until Constellation moves past it, so the count goes up once and
   * never comes back down while the index catches up — which is the flicker this
   * page exists to prevent.
   *
   * Flipping the state *before* the write and reverting on failure would be
   * strictly worse: the bar would record +1 and then -1 against a server total
   * that never moved, and the second delta never expires, so a failed reaction
   * would leave the flush reading one reaction short until the page was
   * reloaded. The write itself is a single round trip and the bar holds its
   * buttons inert for it, so there is feedback either way.
   */
  const handleReact = useCallback(
    async (emoji: ReactionEmoji) => {
      if (!session) return;
      const previous = myReaction;
      setReactionError(null);
      writeCount.current += 1;

      try {
        const { createReaction, deleteReaction } = await import('@/lib/api-client');
        // `subject.cid` is empty by design — see the note in page.tsx.
        // createReaction resolves it against the flush's own repo.
        const created = await createReaction(session, { subject, emoji });
        setMyReaction({ uri: created.uri, emoji });

        // Changing your mind: the new record is already the one on screen, so
        // the old one is cleaned up afterwards and a failure to remove it costs
        // an extra count rather than the reaction the user just asked for.
        if (previous && previous.uri !== created.uri) {
          try {
            await deleteReaction(session, previous.uri);
          } catch (err) {
            console.error('Failed to remove the reaction being replaced:', err);
          }
        }

        void loadCounts();
      } catch (err) {
        console.error('Failed to react:', err);
        // May be SCOPE_UPGRADE_REQUIRED, which ReactionBar compares against the
        // constant it imports and turns into the sign-out-and-back-in notice.
        // Passed straight through rather than reworded.
        setReactionError(errorMessage(err));
      }
    },
    [session, myReaction, subject, loadCounts],
  );

  const handleUnreact = useCallback(async () => {
    if (!session || !myReaction) return;
    setReactionError(null);
    writeCount.current += 1;

    try {
      const { deleteReaction } = await import('@/lib/api-client');
      await deleteReaction(session, myReaction.uri);
      setMyReaction(null);
      void loadCounts();
    } catch (err) {
      console.error('Failed to remove reaction:', err);
      setReactionError(errorMessage(err));
    }
  }, [session, myReaction, loadCounts]);

  /**
   * The merged thread: what the index returned, minus what we deleted, plus
   * what we wrote that it has not seen.
   */
  const replies = useMemo(() => {
    const removed = new Set(removedReplies);
    let merged = fetchedReplies.filter(
      (reply) => reply && typeof reply.uri === 'string' && !removed.has(reply.uri),
    );

    const known = new Set(merged.map((reply) => reply.uri));
    for (const own of ownReplies) {
      if (known.has(own.uri) || removed.has(own.uri)) continue;
      merged = insertReply(merged, own);
      known.add(own.uri);
    }

    return merged;
  }, [fetchedReplies, ownReplies, removedReplies]);

  /**
   * Post a reply, and show it immediately.
   *
   * Genuinely optimistic, unlike the reaction path above, because nothing here
   * derives a number from the index: the row is additive, `ReplyThread` counts
   * the rows it is given rather than a server total, and a reply that failed to
   * send is simply never added. It also never throws away what the writer typed
   * — this rejects on failure so `ReplyThread` can keep the draft in the box and
   * explain, which is what it does with SCOPE_UPGRADE_REQUIRED.
   */
  const handleReply = useCallback(
    async (text: string, emoji: string | undefined, parent: StrongRef) => {
      if (!session) throw new Error('Sign in to reply.');
      writeCount.current += 1;

      const { createReply } = await import('@/lib/api-client');
      const created = await createReply(session, { text, emoji, root: subject, parent });

      const parentRow = replies.find((reply) => reply.uri === parent.uri) ?? null;
      const depth = parent.uri === uri ? 0 : parentRow ? depthOf(parentRow) + 1 : 0;

      setOwnReplies((current) => [
        ...current,
        {
          uri: created.uri,
          cid: created.cid,
          authorDid: session.sub,
          // Left null rather than resolved: this component knows the viewer's
          // DID and not their handle, and spending a round trip on a label that
          // the "You" badge beside it already covers is not worth it. The
          // fetched copy arrives with the verified handle once indexed.
          authorHandle: null,
          // Trimmed and sanitised, which is what `createReply` wrote and what
          // the replies route will hand back — so the text does not change under
          // the reader when the server's copy arrives and replaces this one.
          text: sanitizeText(text.trim()),
          // Through the same narrowing `createReply` applied on the way out, so
          // the optimistic row shows the emoji that was actually written rather
          // than the one that was asked for. (ReplyThread offers no picker, so
          // this is absent in practice; it is here so the two cannot disagree if
          // one ever appears.)
          ...(emoji ? { emoji: toReactionEmoji(emoji) } : {}),
          rootUri: uri,
          parentUri: parent.uri,
          createdAt: new Date().toISOString(),
          depth,
        },
      ]);

      void loadReplies();
    },
    [session, subject, uri, replies, loadReplies],
  );

  const handleDeleteReply = useCallback(
    async (replyUri: string) => {
      if (!session) throw new Error('Sign in to delete your reply.');
      writeCount.current += 1;

      const { deleteReply } = await import('@/lib/api-client');
      await deleteReply(session, replyUri);

      // Held rather than merely dropped: the index will keep returning this
      // reply for a few seconds, and without the suppression the next fetch
      // would put it back.
      setRemovedReplies((current) =>
        current.includes(replyUri) ? current : [...current, replyUri],
      );
      setOwnReplies((current) => current.filter((reply) => reply.uri !== replyUri));

      void loadReplies();
    },
    [session, loadReplies],
  );

  /* ---------------------------------------------------------------------
   * Copy link
   * ------------------------------------------------------------------ */

  const handleCopy = useCallback(async () => {
    // The canonical path, not `location.href`: this page can be reached with a
    // DID in the URL, or with an `@` on the handle, and the link that gets
    // pasted somewhere permanent should be the resolved one.
    const url = new URL(flush.permalinkPath, window.location.origin).toString();

    try {
      // Absent on a page served over plain http, which is a real state on a LAN
      // address rather than a hypothetical one.
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard is unavailable');
      await navigator.clipboard.writeText(url);
      setCopyState('copied');
    } catch (err) {
      console.error('Failed to copy the link:', err);
      setCopyState('failed');
    }

    if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyState('idle'), COPY_FEEDBACK_MS);
  }, [flush.permalinkPath]);

  /* ---------------------------------------------------------------------
   * Render
   * ------------------------------------------------------------------ */

  const milestone = ordinal !== null ? milestoneFor(ordinal) : null;
  // Which edge the sticker hangs off and how far it leans, hashed from the
  // flush's own URI by the same FNV-1a the emoji wells run — so the sticker is
  // in the corner the feed already put it in, and following a timestamp here
  // moves the card without moving the thing stuck to it.
  const sticker = milestone ? stickerPlacementFor(uri) : null;
  // The author gave to the fundraiser and asked to be credited; see lib/donors.
  // Kept clear of the milestone's edge rather than scattered independently, for
  // the reason `secondStickerPlacementFor` gives.
  const donorSticker = donors.dids.has(flush.authorDid)
    ? secondStickerPlacementFor(uri, sticker)
    : null;
  const absoluteDate = formatAbsolute(flush.createdAt);
  const indexDown = countsUnavailable || repliesUnavailable;

  const copyAnnouncement =
    copyState === 'copied'
      ? 'Link copied to your clipboard.'
      : copyState === 'failed'
        ? 'The link could not be copied. It is in your browser address bar.'
        : '';

  return (
    <div className={styles.page}>
      <Link href="/" className={styles.backLink}>
        <span aria-hidden="true">←</span> All flushes
      </Link>

      <article className={`${styles.flushCard} ${milestone ? styles.milestoneCard : ''}`}>
        {/* The milestone, stuck on the card rather than lined up inside it: the
            feed's sticker, at the size a page with room around it can afford.
            Inert — the label is already legible and it overhangs into space the
            back link and the panel below own. */}
        {sticker && milestone && (
          <span
            className={styles.sticker}
            data-slot={sticker.slot}
            style={{ '--sticker-tilt': `${sticker.rotation}deg` } as CSSProperties}
          >
            <span aria-hidden="true" className={styles.stickerEmoji}>
              {milestone.emoji}
            </span>
            <span className={styles.visuallyHidden}>This was their </span>
            {milestone.label}
          </span>
        )}

        {/* The donor sticker, on the same terms. The announced sentence names
            who is making the claim; see the same block in the feed. */}
        {donorSticker && (
          <span
            className={`${styles.sticker} ${styles.donorSticker}`}
            data-slot={donorSticker.slot}
            style={{ '--sticker-tilt': `${donorSticker.rotation}deg` } as CSSProperties}
          >
            <span aria-hidden="true" className={styles.stickerEmoji}>
              {DONOR_EMOJI}
            </span>
            <span aria-hidden="true">{DONOR_STICKER_LABEL}</span>
            <span className={styles.visuallyHidden}>{DONOR_BADGE_TITLE}</span>
          </span>
        )}

        <div className={styles.flushHead}>
          {/* The same six fills the feed deals out, hashed from the flush's own
              URI by the same function — so a flush wears one colour in the
              timeline, in its unfurl and here. */}
          <span className={styles.emoji} data-tone={toneFor(flush.uri)}>
            {flush.emoji}
          </span>

          <div className={styles.identity}>
            <h1 className={styles.title}>
              <Link href={flush.profileHref} className={styles.authorLink}>
                {flush.authorLabel}
              </Link>{' '}
              <span className={styles.titleVerb}>flushed</span>
            </h1>

            {/* Dropped rather than faked when the stored timestamp is
                implausible: `created_at` is client-declared and one live row
                claims the year 1 AD. */}
            {absoluteDate && (
              <p className={styles.byline}>
                <time dateTime={flush.createdAt ?? undefined}>{absoluteDate}</time>
                {relativeTime && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span>{relativeTime}</span>
                  </>
                )}
              </p>
            )}
          </div>
        </div>

        {/* A flush with no text is legal — the lexicon requires the field, not
            characters in it — and renders as the well and the byline alone. */}
        {flush.text && <p className={styles.text}>{flush.text}</p>}

        <div className={styles.cardFooter}>
          {/* Suppressed on a milestone, where the sticker overhead is already
              saying "1,000th flush" — printing it twice on one card is not
              emphasis. */}
          {!milestone && ordinal !== null && (
            <p className={styles.ordinal}>{formatOrdinal(ordinal)} flush</p>
          )}

          <button
            type="button"
            className={styles.copyButton}
            // Fixed, so the visible label can confirm the copy without the
            // control renaming itself under the reader's cursor.
            aria-label="Copy a link to this flush"
            onClick={() => void handleCopy()}
          >
            <span aria-hidden="true" className={styles.copyGlyph}>
              {copyState === 'copied' ? '✓' : '🔗'}
            </span>
            {copyState === 'copied'
              ? 'Link copied'
              : copyState === 'failed'
                ? 'Copy failed'
                : 'Copy link'}
          </button>
        </div>
      </article>

      {/* Present from first render, empty: a live region created in the same
          commit as its first message is usually not announced at all. */}
      <span role="status" className={styles.visuallyHidden}>
        {copyAnnouncement}
      </span>

      {indexDown && (
        // Page content rather than a live region, for the same reason: it is
        // rendered together with its own text and nothing would announce it.
        <p className={styles.indexNotice}>
          <span aria-hidden="true">🛠️</span> Reactions and replies are read from a public index
          that is not answering right now, so some may be missing from this page. Nothing you have
          posted is affected.
        </p>
      )}

      {/* The "Reactions" heading that used to sit above the wells, kept but no
          longer drawn. The feed's drawer has no heading and this page must not
          grow one, or the two stop matching; but this is a document that people
          navigate by heading, and dropping it outright would leave a gap in the
          outline between the flush and ReplyThread's own "Replies". It sits
          before the panel rather than around it, so the implicit section it
          opens — the wells, and the line naming who reacted — closes exactly
          where that next heading starts. */}
      <h2 className={styles.visuallyHidden}>Reactions</h2>

      {/* The drawer, open, with nothing wrapped round it.
       *
       * Not `ReactionBar` and `ReplyThread` laid out again by this file: that
       * would be a second arrangement of the same two components, free to drift
       * from the one the feed shows, and it would miss the thing the drawer adds
       * on top of them — the line naming who reacted, which this page is the
       * only one that can afford to fetch and was the only one not showing it.
       *
       * There is no `grid-template-rows` wrapper because there is nothing to
       * expand: a permalink is the expanded state, arrived at directly.
       */}
      <EngagementDrawer
        subject={subject}
        counts={counts}
        replies={replies}
        loading={repliesLoading}
        signedIn={signedIn}
        viewerDid={viewerDid}
        myReactionUri={myReaction?.uri ?? null}
        myEmoji={myReaction?.emoji ?? null}
        onReact={handleReact}
        onUnreact={handleUnreact}
        onReply={handleReply}
        onDeleteReply={handleDeleteReply}
        error={reactionError}
        reactors={reactors}
      />
    </div>
  );
}

function formatAbsolute(createdAt: string | null): string | null {
  if (!createdAt) return null;
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? null : DATE_FORMAT.format(date);
}
