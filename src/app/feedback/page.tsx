'use client';

import { useCallback, useMemo, useState } from 'react';
import styles from './feedback.module.css';
import FeedbackComposer from '@/components/FeedbackComposer';
import FeedbackItem from '@/components/FeedbackItem';
import { Skeleton } from '@/components/Skeleton';
import { useAuth } from '@/lib/auth-context';
import { useJsonQuery } from '@/lib/fetch-json';
import { useFeedbackVotes, voteDelta } from '@/lib/useFeedbackVotes';
import {
  BOARD_EMPTY,
  BOARD_EXPLAINER,
  BOARD_LEAD,
  BOARD_TITLE,
  BOARD_UNAVAILABLE,
  BOARD_UNCONFIGURED,
  DEFAULT_SORT,
  SORT_LABELS,
  SORT_MODES,
  sortItems,
  type BoardItem,
  type BoardResponse,
  type SortMode,
} from '@/lib/feedback';

/**
 * The feedback board.
 *
 * One fetch, and then everything on this page is a rearrangement of what it
 * returned. That is why the sort buttons and the tag filter change no URL and
 * ask nothing: the route already ranked and returned the page, `sortItems` is
 * the same function it used, and re-running it in the browser is free where
 * another round trip is not.
 *
 * A client component all the way down, unlike /about and /donate, because
 * everything here depends on who is looking: which suggestions you have voted
 * on, whether you can post, and whether your session is old enough to need a
 * new grant. `layout.tsx` beside this carries the metadata a client component
 * cannot export.
 *
 * ## Optimistic posting
 *
 * A suggestion filed here is prepended to the list immediately rather than
 * waiting for the board to be re-fetched, and it has to be: the route is cached
 * for a minute at the CDN and Constellation lags the firehose by seconds, so a
 * re-fetch would very likely come back without it. The record exists — the PDS
 * accepted it — so showing it is the honest thing to do, and it lands in its
 * real position on the next visit.
 */
export default function FeedbackPage() {
  const { isAuthenticated, session } = useAuth();
  const { votes, pending, error: voteError, cast } = useFeedbackVotes(session);

  const [sort, setSort] = useState<SortMode>(DEFAULT_SORT);
  const [tag, setTag] = useState<string | null>(null);

  // Adjustments made in this tab, laid over whatever the route returned:
  // suggestions posted just now, and the vote counts the reader has moved. Kept
  // apart from the fetched data rather than merged into it so that a refetch
  // does not have to know how to preserve them.
  const [posted, setPosted] = useState<BoardItem[]>([]);
  const [nudges, setNudges] = useState<Map<string, { up: number; down: number }>>(new Map());

  const { data, error, loading } = useJsonQuery<BoardResponse>('/api/feedback/board');

  const space = data?.space ?? null;
  const indexAvailable = data?.indexAvailable ?? true;

  const items = useMemo(() => {
    const fetched = data?.items ?? [];
    // Posted first and then deduplicated, so a refetch that *did* catch up
    // replaces the optimistic copy rather than showing it twice. The fetched
    // one wins on content — it has been through the content filter and has real
    // counts — which is why the map is seeded from the optimistic list and then
    // overwritten.
    const merged = new Map<string, BoardItem>();
    for (const item of posted) merged.set(item.uri, item);
    for (const item of fetched) merged.set(item.uri, item);

    const adjusted = [...merged.values()].map((item) => {
      const nudge = nudges.get(item.uri);
      if (!nudge) return item;
      // Clamped at zero: a count cannot go negative, and the one way it could
      // try is a reader taking back a vote the index had not counted yet.
      return {
        ...item,
        upvotes: Math.max(0, item.upvotes + nudge.up),
        downvotes: Math.max(0, item.downvotes + nudge.down),
      };
    });

    const ranked = sortItems(adjusted, sort);
    return tag ? ranked.filter((item) => item.tags.includes(tag)) : ranked;
  }, [data, posted, nudges, sort, tag]);

  const onVote = useCallback(
    async (item: BoardItem, direction: 'up' | 'down') => {
      const held = votes.get(item.uri) ?? null;
      const next = held === direction ? null : direction;

      const result = await cast({ uri: item.uri, cid: item.cid }, direction);
      // Only recorded when the write landed. `useFeedbackVotes` has already
      // rolled the button back on a failure, and moving the number anyway would
      // leave the two halves of the control disagreeing.
      if (result !== next) return;

      const delta = voteDelta(held, next);
      setNudges((current) => {
        const updated = new Map(current);
        const existing = updated.get(item.uri) ?? { up: 0, down: 0 };
        updated.set(item.uri, {
          up: existing.up + delta.up,
          down: existing.down + delta.down,
        });
        return updated;
      });
    },
    [cast, votes],
  );

  /** Every tag the board offers, plus any a suggestion carries that it doesn't. */
  const tagOptions = useMemo(() => {
    const options = new Map(space?.tags.map((entry) => [entry.value, entry.label]) ?? []);
    // A tag on a suggestion that the space no longer declares still filters:
    // the vocabulary can be edited and the records that used the old one are
    // still on the board, so dropping it here would leave rows nothing can
    // reach.
    for (const item of data?.items ?? []) {
      for (const value of item.tags) if (!options.has(value)) options.set(value, value);
    }
    return [...options.entries()];
  }, [space, data]);

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <h1 className={styles.title}>{BOARD_TITLE}</h1>
        <p className={styles.subtitle}>{BOARD_LEAD}</p>
      </header>

      <p className={styles.explainer}>{BOARD_EXPLAINER}</p>

      {loading && !data ? (
        <BoardSkeleton />
      ) : !space ? (
        <p className={styles.notice}>
          {indexAvailable && !error ? BOARD_UNCONFIGURED : BOARD_UNAVAILABLE}
        </p>
      ) : (
        <>
          <FeedbackComposer
            space={space}
            onPosted={(entry) =>
              setPosted((current) => [
                {
                  uri: entry.uri,
                  cid: entry.cid,
                  author: {
                    did: session?.sub ?? '',
                    // Nothing is known about the author here beyond the DID,
                    // and asking would be a round trip to label a row that is
                    // about to be replaced by the fetched copy. The byline
                    // falls back to the DID, which is honest for the minute it
                    // lasts.
                    handle: null,
                    displayName: null,
                    avatar: null,
                  },
                  title: entry.title,
                  body: entry.body || null,
                  tags: entry.tags,
                  createdAt: new Date().toISOString(),
                  imageCount: 0,
                  upvotes: 0,
                  downvotes: 0,
                  replyCount: 0,
                  status: null,
                },
                ...current,
              ])
            }
          />

          <div className={styles.controls}>
            <div className={styles.sorts} role="group" aria-label="Sort suggestions">
              {SORT_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`${styles.sortButton} ${sort === mode ? styles.sortActive : ''}`}
                  aria-pressed={sort === mode}
                  data-sound="tap"
                  onClick={() => setSort(mode)}
                >
                  {SORT_LABELS[mode]}
                </button>
              ))}
            </div>

            {tagOptions.length > 0 && (
              <div className={styles.filters} role="group" aria-label="Filter by kind">
                <button
                  type="button"
                  className={`${styles.filterButton} ${tag === null ? styles.filterActive : ''}`}
                  aria-pressed={tag === null}
                  data-sound="tap"
                  onClick={() => setTag(null)}
                >
                  All
                </button>
                {tagOptions.map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={`${styles.filterButton} ${tag === value ? styles.filterActive : ''}`}
                    aria-pressed={tag === value}
                    data-sound="tap"
                    onClick={() => setTag(tag === value ? null : value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* role="alert" so a refused write is announced. It sits above the
              list rather than beside the arrow that caused it: a board is long,
              the arrow may have scrolled away, and one message in a known place
              beats one per row. */}
          <div role="alert">
            {voteError && <p className={styles.error}>{voteError}</p>}
          </div>

          {items.length === 0 ? (
            <p className={styles.notice}>
              {!indexAvailable || error
                ? BOARD_UNAVAILABLE
                : tag
                  ? 'Nothing filed under that yet.'
                  : BOARD_EMPTY}
            </p>
          ) : (
            <>
              <ul className={styles.list}>
                {items.map((item) => (
                  <li key={item.uri}>
                    <FeedbackItem
                      item={item}
                      held={votes.get(item.uri) ?? null}
                      pending={pending.has(item.uri)}
                      signedIn={isAuthenticated}
                      onVote={(direction) => void onVote(item, direction)}
                    />
                  </li>
                ))}
              </ul>

              {/* Said out loud rather than left for somebody to notice. The
                  route ranks every candidate before it truncates, so this is
                  "the top N of everything" and not "the newest N" — but it is
                  still not all of it, and a board that quietly showed a subset
                  would be a board where a suggestion could be invisible. */}
              {data && data.total > items.length && !tag && (
                <p className={styles.truncation}>
                  Showing {items.length} of {data.total}.
                </p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Three card-shaped blanks while the first fetch is in flight.
 *
 * Deliberately not a spinner: this page is a list of cards, and the shape of
 * what is coming is worth showing. Three rather than a full page of them,
 * because the point is to say "a list is loading" and not to draw a fake one.
 */
function BoardSkeleton() {
  return (
    <div className={styles.list} aria-hidden="true">
      {[0, 1, 2].map((index) => (
        <div key={index} className={styles.skeletonCard}>
          <Skeleton width="44px" height="60px" radius="16px" />
          <div className={styles.skeletonBody}>
            <Skeleton width="70%" height="1.2rem" />
            <Skeleton width="100%" height="0.9rem" />
            <Skeleton width="40%" height="0.8rem" />
          </div>
        </div>
      ))}
    </div>
  );
}
