/**
 * The stateful half of the interaction layer, shared by the feed and profiles.
 *
 * Both pages render a list of flushes, and both need the same five things: two
 * batched requests per page of rows, one read of the viewer's own reactions per
 * session, a per-row error, a per-row count, and a way to write a reaction
 * without the number on screen disagreeing with the number in the drawer. That
 * was about 380 lines living twice, and the copies had already come apart —
 * one page had grown an in-flight write map and a sequence token for the swipe
 * gesture, the other had not, so the same double-tap produced different totals
 * depending on which surface you did it on.
 *
 * This is the feed's version, which was the superset. The profile gains the
 * overtaking rules it did not have; nothing about its behaviour at rest
 * changes, because with no gesture writing reactions its pending map is always
 * empty and every read falls through to the confirmed record.
 *
 * What is deliberately NOT here: the reply threads. The feed reads a thread
 * once when a drawer opens and never re-reads it, the profile does the same,
 * and the permalink merges an index fetch against locally-held writes in both
 * directions. Those are three genuinely different state machines over the same
 * data, and the pure ordering rule they do share is in `flush-interactions.ts`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { OAuthSession } from '@atproto/oauth-client-browser';
import { errorMessage, fetchJson, isAbortError } from './fetch-json';
import { BATCH_DELAY_MS, BATCH_URIS, safeCount } from './flush-interactions';
import { FLUSHING_NSID } from './oauth/scopes';
import { parseAtUri, type FlushEntry } from './types/flush';
import type { InteractionCounts } from './types/interactions';
import type { ReactionEmoji } from './reaction-emoji';

/** A reaction record the viewer holds, as the UI needs it. */
export interface ViewerReaction {
  uri: string;
  emoji: string;
}

/** A row the caller wants counts for. `pending` rows are skipped — see below. */
export interface QueueableRow {
  entry: FlushEntry;
  pending?: boolean;
}

export function useFlushInteractions(session: OAuthSession | null) {
  const [counts, setCounts] = useState<Record<string, InteractionCounts>>({});
  const [ordinals, setOrdinals] = useState<Record<string, number>>({});
  const [myReactions, setMyReactions] = useState<Record<string, ViewerReaction>>({});
  /**
   * Flush uri -> why the last reaction attempt on that row failed. Per row, so
   * one refusal does not put an error under every flush on the page.
   */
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

  /**
   * Flush uri -> the viewer's own reaction as they currently believe it, while
   * a write is in the air. Never shown to `ReactionBar`, which derives its own
   * count delta from `myReactions` and would count an optimistic flip twice.
   */
  const [pendingReactions, setPendingReactions] = useState<
    Record<string, { seq: number; emoji: ReactionEmoji | null }>
  >({});
  const reactionSeq = useRef(0);
  /** Flush uri -> the sequence number of the newest action on that row. */
  const latestAction = useRef<Map<string, number>>(new Map());
  /**
   * Flush uri -> the create still in the air for it.
   *
   * A reaction swiped on and straight back off again has no record uri to
   * delete yet, and the removal used to find nothing to delete and quietly do
   * nothing. Resolves to the created record's uri, or to null if the write
   * failed. Never rejects — a rejection here would be one nobody is waiting on
   * at the time it happens.
   */
  const pendingCreate = useRef<Map<string, Promise<string | null>>>(new Map());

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

  /**
   * The signal every batch request on this mount shares, for a caller with a
   * request of its own to cancel on the same terms.
   *
   * A thread fetch is the case: it is started by opening a drawer rather than
   * by a page of rows arriving, so it is not one of ours, but navigating away
   * should still cancel it.
   */
  const batchSignal = useCallback(() => batchAbort.current?.signal, []);

  const drainAskQueue = useCallback(() => {
    askTimer.current = null;
    const queued = askQueue.current;
    askQueue.current = [];
    for (let start = 0; start < queued.length; start += BATCH_URIS) {
      void loadBatch(queued.slice(start, start + BATCH_URIS));
    }
  }, [loadBatch]);

  /**
   * Queue anything on screen we have not asked about yet.
   *
   * Call from an effect keyed on the visible rows. Pending rows are skipped:
   * this tab wrote them a moment ago, so the index has nothing for them, and
   * the confirmed row that replaces one carries the same uri and is queued
   * then.
   */
  const queueRows = useCallback(
    (rows: readonly QueueableRow[]) => {
      const fresh: string[] = [];
      for (const { entry, pending } of rows) {
        if (pending) continue;
        if (askedFor.current.has(entry.uri)) continue;
        const parsed = parseAtUri(entry.uri);
        if (!parsed || parsed.collection !== FLUSHING_NSID) continue;
        askedFor.current.add(entry.uri);
        fresh.push(entry.uri);
      }
      askQueue.current.push(...fresh);

      // Armed from the queue's length rather than from `fresh`, so a run that
      // adds nothing new still re-arms a timer that was cancelled out from
      // under it. Strict Mode does exactly that on mount — it tears the effect
      // above down and builds it again, and its cleanup clears this timer —
      // and without the re-arm the first page's counts would never be asked
      // for in development.
      if (askQueue.current.length > 0 && askTimer.current === null) {
        askTimer.current = setTimeout(drainAskQueue, BATCH_DELAY_MS);
      }
    },
    [drainAskQueue],
  );

  /**
   * Forget everything, for a surface that has changed which account it is
   * about.
   *
   * `askedFor` is the one that matters and the one easiest to miss: a row this
   * page has already asked about is never asked about again, so leaving it
   * populated silently breaks the second profile a visitor opens.
   */
  const resetInteractions = useCallback(() => {
    askedFor.current = new Set();
    askQueue.current = [];
    if (askTimer.current !== null) {
      clearTimeout(askTimer.current);
      askTimer.current = null;
    }
    latestAction.current = new Map();
    pendingCreate.current = new Map();
    setCounts({});
    setOrdinals({});
    setReactionDelta({});
    setReactionErrors({});
    setPendingReactions({});
  }, []);

  /**
   * What the viewer has already reacted to, read from their own PDS.
   *
   * Not from Constellation: the backlink index lags the firehose by seconds,
   * so straight after reacting it still reports nothing and the button would
   * flicker back to unpressed. The user's own repo is authoritative and
   * immediate. One call per session, not one per row — and note this is the
   * *viewer's* repo, which on someone else's profile is a different account
   * from the one the page is about.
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
        const { listMyReactions } = await import('./api-client');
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

        const next: Record<string, ViewerReaction> = {};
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

  const setReactionError = useCallback((uri: string, message: string | null) => {
    setReactionErrors((current) => {
      if (message === null) {
        if (!(uri in current)) return current;
        const next = { ...current };
        delete next[uri];
        return next;
      }
      return { ...current, [uri]: message };
    });
  }, []);

  /**
   * Record one of the viewer's own reactions against a row.
   *
   * +1 for a reaction on a row that had none of theirs, -1 for taking one back,
   * and nothing at all for a swap — the record is replaced, so the total does
   * not move. See `reactionDelta` for why this is not written straight into
   * `counts`.
   */
  const nudgeReactionCount = useCallback((uri: string, delta: number) => {
    if (delta === 0) return;
    setReactionDelta((current) => ({ ...current, [uri]: (current[uri] ?? 0) + delta }));
  }, []);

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
   * Merge a per-emoji tally into a row's counts.
   *
   * `byEmoji` is the one thing the batch route does not return — it counts, it
   * does not break the total down — and full-mode `ReactionBar` puts a tally
   * under each of the eight wells. Merged into the row's counts rather than
   * passed separately so the bar has one source for every number it shows. The
   * aggregate fields are left alone: the replies route's `total` counts
   * reaction records, and `reactors` — distinct DIDs — it does not know at all.
   */
  const mergeByEmoji = useCallback(
    (uri: string, byEmoji: InteractionCounts['byEmoji']) => {
      setCounts((current) => {
        const held = current[uri];
        if (!held) return current;
        return { ...current, [uri]: { ...held, byEmoji } };
      });
    },
    [],
  );

  /**
   * Fold a row's pending delta into its count, once the drawer that was also
   * showing it has been closed.
   *
   * Only where a count already exists. An absent key means the batch route could
   * not answer for that flush, and writing one now would turn "we do not know"
   * into a confident number that happens to be 1 — the at-rest line stays silent
   * on those rows for the same reason, so the delta is simply dropped.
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
   * Put the viewer's intent on the row now, and hand back the token that owns
   * it. See `pendingCreate`.
   */
  const markPending = useCallback((uri: string, emoji: ReactionEmoji | null): number => {
    const seq = reactionSeq.current + 1;
    reactionSeq.current = seq;
    latestAction.current.set(uri, seq);
    setPendingReactions((current) => ({ ...current, [uri]: { seq, emoji } }));
    return seq;
  }, []);

  /** Whether this action is still the newest on its row. See `latestAction`. */
  const isLatest = useCallback(
    (uri: string, seq: number): boolean => latestAction.current.get(uri) === seq,
    [],
  );

  /**
   * Stand the mark down, but only if it is still ours.
   *
   * A later action on the same row has already replaced what this one was
   * showing, and clearing it here would drop the newer answer back to whatever
   * the last confirmed record says — which is the older one.
   */
  const clearPending = useCallback((uri: string, seq: number) => {
    setPendingReactions((current) => {
      if (current[uri]?.seq !== seq) return current;
      const next = { ...current };
      delete next[uri];
      return next;
    });
  }, []);

  /**
   * What the viewer believes their reaction on a row is: the write in flight if
   * there is one, the confirmed record otherwise.
   *
   * This is the answer the *gesture* needs. `myReactions` is the answer a
   * *record* needs — which is why `ReactionBar` is still given that one, and
   * still applies its own delta over it, untouched by any of this.
   */
  const viewerEmoji = useCallback(
    (uri: string): string | null => {
      const flight = pendingReactions[uri];
      if (flight) return flight.emoji;
      return myReactions[uri]?.emoji ?? null;
    },
    [pendingReactions, myReactions],
  );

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
  const react = useCallback(
    async (entry: FlushEntry, emoji: ReactionEmoji) => {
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
        const { createReaction } = await import('./api-client');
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
            const { deleteReaction } = await import('./api-client');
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
    },
    [
      session,
      myReactions,
      viewerEmoji,
      setReactionError,
      markPending,
      nudgeReactionCount,
      isLatest,
      clearPending,
    ],
  );

  /** Take back the reaction on a row, confirmed or still in the air. */
  const unreact = useCallback(
    async (entry: FlushEntry) => {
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
        const { deleteReaction } = await import('./api-client');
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
    },
    [
      session,
      myReactions,
      viewerEmoji,
      setReactionError,
      markPending,
      nudgeReactionCount,
      isLatest,
      clearPending,
    ],
  );

  return {
    counts,
    ordinals,
    myReactions,
    reactionErrors,
    reactionDelta,
    pendingReactions,
    queueRows,
    batchSignal,
    resetInteractions,
    setReactionError,
    nudgeReactionCount,
    nudgeReplyCount,
    mergeByEmoji,
    settleReactionDelta,
    viewerEmoji,
    react,
    unreact,
  };
}
