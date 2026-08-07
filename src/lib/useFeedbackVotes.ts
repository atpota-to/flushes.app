'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { OAuthSession } from '@atproto/oauth-client-browser';
import type { Ref } from './userinput';
import type { VoteDirection } from './feedback-client';

/**
 * Which suggestions the signed-in user has voted on, and how to change that.
 *
 * The vote buttons cannot be driven from the counts alone. Those come from
 * Constellation, which lags the firehose by seconds — so for those seconds
 * after somebody votes, the index still reports nothing and a page trusting it
 * would draw the button un-pressed for the one person who definitely pressed
 * it. Their own repo is authoritative and immediate, so this loads it once per
 * sign-in and then keeps the answer in memory as the source of truth for what
 * the buttons look like.
 *
 * Three states per suggestion, which is one more than a boolean and is why this
 * is a Map of a nullable rather than a Set:
 *
 *   'up'    the user is for it
 *   'down'  the user is against it
 *   absent  no vote — which is also what taking one back leaves behind
 *
 * The counts on screen are adjusted locally too, by the caller, using `delta`.
 * That is the other half of not waiting for the index: pressing a button has to
 * move the number beside it, and the number it moves is the one this app
 * printed a moment ago rather than one it re-fetched.
 *
 * ## What happens when a write fails
 *
 * The optimistic state is rolled back and the error is reported. It is not left
 * showing as voted with an apology underneath, because the whole point of an
 * optimistic update is that the screen matches the repo, and a failed write
 * means it does not. A scope refusal — every session issued before `/feedback`
 * existed, which is all of them — surfaces as `SCOPE_UPGRADE_REQUIRED` and the
 * page offers to reauthorize.
 */
export interface FeedbackVotes {
  /** Subject URI -> the direction held. Empty while loading, and when signed out. */
  votes: Map<string, VoteDirection>;
  /** Subject URIs with a write in flight, so a button can disable itself. */
  pending: Set<string>;
  /** The last write failure, or null. Cleared by the next attempt. */
  error: string | null;
  /**
   * Cast, change or clear a vote. Pressing the direction already held clears it,
   * which is what every voting UI does and what people expect from a toggle.
   *
   * Resolves to the direction now held, or null if the write failed and the
   * optimistic state was rolled back.
   */
  cast: (subject: Ref, direction: 'up' | 'down') => Promise<VoteDirection>;
}

export function useFeedbackVotes(session: OAuthSession | null): FeedbackVotes {
  const [votes, setVotes] = useState<Map<string, VoteDirection>>(new Map());
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  // Read inside `cast` so the callback does not have to change identity every
  // time a vote lands — which would re-render every row on the board on every
  // press, for a value the callback only reads and never renders.
  const votesRef = useRef(votes);
  votesRef.current = votes;

  const did = session?.sub;

  useEffect(() => {
    if (!session || !did) {
      setVotes(new Map());
      return;
    }

    let live = true;
    (async () => {
      try {
        // Imported here rather than at module scope: this module is pulled in by
        // the board page, and `feedback-client` imports the atproto SDK at its
        // top. A static import would put ~130 kB of it in the initial bundle of
        // a page that mostly gets read by people who are not signed in. Same
        // reasoning as the `await import()` calls around `api-client.ts`.
        const { listMyVotes } = await import('./feedback-client');
        const mine = await listMyVotes(session);
        if (live) setVotes(mine);
      } catch (loadError) {
        // Costs the buttons their pressed state until the index catches up,
        // which is a second or two, and is not worth a banner: nothing the user
        // did failed. The write path is where a refusal is worth reporting.
        console.info('Could not read your votes:', loadError);
      }
    })();

    return () => {
      live = false;
    };
    // Keyed on the DID rather than on the session object, which is replaced
    // whenever a token refreshes: the votes behind a given account do not
    // change because a token did.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [did]);

  const cast = useCallback(
    async (subject: Ref, direction: 'up' | 'down'): Promise<VoteDirection> => {
      if (!session) return null;

      const held = votesRef.current.get(subject.uri) ?? null;
      const next: VoteDirection = held === direction ? null : direction;

      setError(null);
      setPending((current) => new Set(current).add(subject.uri));
      setVotes((current) => {
        const updated = new Map(current);
        if (next === null) updated.delete(subject.uri);
        else updated.set(subject.uri, next);
        return updated;
      });

      try {
        const { castVote } = await import('./feedback-client');
        await castVote(session, { subject, direction: next });
        return next;
      } catch (writeError) {
        // Rolled all the way back to what the repo still holds, rather than to
        // "no vote": a failed switch from up to down leaves the up in place,
        // because that is what is actually there.
        setVotes((current) => {
          const updated = new Map(current);
          if (held === null) updated.delete(subject.uri);
          else updated.set(subject.uri, held);
          return updated;
        });
        setError(
          writeError instanceof Error && writeError.message
            ? writeError.message
            : 'Could not save your vote.',
        );
        return null;
      } finally {
        setPending((current) => {
          const updated = new Set(current);
          updated.delete(subject.uri);
          return updated;
        });
      }
    },
    [session],
  );

  return { votes, pending, error, cast };
}

/**
 * How much a vote change moves the two counts on screen.
 *
 * Split out of the components because both the board row and the permalink
 * header apply it, and getting it subtly different in one of them is the class
 * of bug where a number drifts by one every time somebody changes their mind.
 *
 * Returns the delta to add to (upvotes, downvotes) when going from `held` to
 * `next` — where either can be null, and both can be the same, which is a
 * no-op.
 */
export function voteDelta(
  held: VoteDirection,
  next: VoteDirection,
): { up: number; down: number } {
  const score = (direction: VoteDirection) => ({
    up: direction === 'up' ? 1 : 0,
    down: direction === 'down' ? 1 : 0,
  });
  const before = score(held);
  const after = score(next);
  return { up: after.up - before.up, down: after.down - before.down };
}
