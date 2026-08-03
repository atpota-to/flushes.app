'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { LogIn } from 'lucide-react';
import styles from './page.module.css';
import { useAuth } from '@/lib/auth-context';
import { containsBannedWords, sanitizeText } from '@/lib/content-filter';
import { formatRelativeTime } from '@/lib/time-utils';
import EditFlushModal from '@/components/EditFlushModal';
import ComposeFlushModal from '@/components/ComposeFlushModal';
import { FeedRowSkeleton } from '@/components/Skeleton';
import { isAllowedEmoji, type FlushEmoji } from '@/lib/flush-emoji';
import { toneFor } from '@/lib/emoji-tone';
import type { FlushEntry } from '@/lib/types/flush';
import { fetchJson, isAbortError, errorMessage } from '@/lib/fetch-json';
import { useFlushActions } from '@/lib/useFlushActions';
import { useFlushStream } from '@/lib/useFlushStream';

/** Rate limit: this many flushes inside RATE_LIMIT_WINDOW_MS. */
const RATE_LIMIT_MAX = 2;
const RATE_LIMIT_WINDOW_MS = 30 * 60 * 1000;
/** How many placeholder rows to show before the first feed response lands. */
const SKELETON_ROWS = 6;

/**
 * What a feed row actually prints for a flush.
 *
 * Lifted verbatim out of the JSX, where it was a four-deep nested ternary. The
 * ".is" branch exists because "@dame.is is flushing" reads as a stutter, so the
 * leading "is " is dropped for handles that already end in it.
 */
function displayText(entry: FlushEntry): string {
  const handleEndsWithIs = Boolean(
    entry.authorHandle && entry.authorHandle.endsWith('.is'),
  );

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

export default function Home() {
  const { isAuthenticated, isLoading: authLoading, session } = useAuth();
  const did = session?.sub;

  // The composer is a dialog, so all it needs from the page is whether it is
  // open; its own text, emoji, error and submitting state live inside it.
  const [composerOpen, setComposerOpen] = useState(false);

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
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Flushes this tab has written but the feed API has not returned yet. They
  // render immediately at reduced opacity and are reconciled by uri on the next
  // fetch, which is why rows are keyed by uri: the optimistic row and the
  // confirmed row share one, so React updates in place instead of unmounting
  // one row and mounting another that looks identical.
  const [pendingEntries, setPendingEntries] = useState<FlushEntry[]>([]);
  const [newEntryUris, setNewEntryUris] = useState<Set<string>>(new Set());

  // Tracks socket transitions so a *re*connect can trigger a catch-up fetch
  // while the first connect does not (the mount effect has already fetched).
  const hasConnected = useRef(false);
  const wasLive = useRef(false);

  // Whether the placeholder rows have already been handed over to real ones.
  const revealedRef = useRef(false);

  // Live flushes. The feed used to be a Refresh button and a cachebuster; this
  // is the same stream the firehose worker consumes, opened in the visitor's
  // own browser so it costs the deployment nothing. The HTTP fetch below still
  // loads the first page — Jetstream only carries what happens from now on.
  const { status: streamStatus } = useFlushStream({
    onCreate: (entry) => {
      setEntries((current) =>
        // A create can arrive twice (reconnect replay), and our own flush
        // arrives here as well as via the optimistic path, so uri is the guard.
        current.some((e) => e.uri === entry.uri) ? current : [entry, ...current],
      );
      setNewEntryUris((current) => {
        const next = new Set(current);
        next.add(entry.uri);
        return next;
      });
      // Let the highlight fade rather than pinning it forever.
      setTimeout(() => {
        setNewEntryUris((current) => {
          if (!current.has(entry.uri)) return current;
          const next = new Set(current);
          next.delete(entry.uri);
          return next;
        });
      }, 4000);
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

  const {
    editingFlush,
    setEditingFlush,
    actionError,
    actionSuccess,
    handleUpdate: handleUpdateFlush,
    handleDelete: handleDeleteFlush,
  } = useFlushActions({ session, setEntries });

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

    if (text && containsBannedWords(text)) {
      return 'Uh oh, looks like you have a potty mouth. Try flushing again, but go a bit easier on the language please... this is a semi-family-friendly restroom';
    }

    const wait = rateLimitWaitMs();
    if (wait > 0) {
      return `${RATE_LIMIT_MAX} flushes in half an hour is plenty — any more and it\u2019s plunger territory. 🪠 Try again in ${formatWait(wait)}.`;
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

    // createPost hands back the created record's uri and cid, which is
    // everything a feed row needs except the handle — and pending rows are
    // labelled "You" rather than linking to a profile, so the handle here is
    // only a placeholder until the real row arrives.
    const optimistic: FlushEntry = {
      id: result.data.uri,
      uri: result.data.uri,
      cid: result.data.cid,
      authorDid: session.sub,
      authorHandle:
        entries.find((entry) => entry.authorDid === session.sub)?.authorHandle ??
        session.sub,
      text: formattedText,
      emoji,
      createdAt,
    };

    // No success banner and no timers. The row is the confirmation: the dialog
    // closes as soon as this resolves and the flush is already on screen behind
    // it, where the old flow showed a banner, waited 2s, then waited another
    // 500ms and replaced the whole feed with a spinner.
    setPendingEntries((current) => [optimistic, ...current]);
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

      const data = await fetchJson<{ entries?: FlushEntry[] }>(url, {
        signal: controller.signal,
        noStore: true,
      });
      const received = data.entries ?? [];
      const receivedUris = new Set(received.map((entry) => entry.uri));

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
    // The cursor must be a database id, and live rows from Jetstream are keyed
    // by uri because no row exists for them yet. They are prepended, so the
    // last entry is normally a database row anyway — but find the last numeric
    // id explicitly rather than depending on that.
    const oldestEntry = [...entries]
      .reverse()
      .find((entry) => typeof entry.id === 'number' || /^\d+$/.test(String(entry.id)));
    if (!oldestEntry) return;

    setLoadingMore(true);
    setError(null);

    feedRequest.current?.abort();
    const controller = new AbortController();
    feedRequest.current = controller;
    latestOlderFetch.current = controller;

    try {
      const url = `/api/bluesky/feed-simple?before=${oldestEntry.id}&_t=${Date.now()}`;
      const data = await fetchJson<{ entries?: FlushEntry[] }>(url, {
        signal: controller.signal,
        noStore: true,
      });

      const older = data.entries ?? [];
      if (older.length > 0) {
        // The list is never unmounted now, so the scroll position never moves
        // and the old save/restore around this append is gone.
        setEntries((current) => [...current, ...older]);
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
            The Premiere Social Network for the Universal Human Experience
          </h1>
          <p className={styles.description}>
            Currently flushing? Tell the world.
          </p>
          {/* The credit chip that sat here is on the About page now: it is a
              colophon, and a colophon between the tagline and the feed is one
              more thing to read past before anything happens. */}
        </div>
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
              Post a flush
            </button>
          ) : (
            // The same shape as the compose trigger it stands in for — one
            // full-width pill, same height, same slot — so signing in swaps the
            // label rather than rearranging the top of the page. It used to be
            // a prompt reading "Got something to flush?" beside a small Log in
            // pill, which asked a question nobody needed answering to find the
            // button.
            <Link href="/auth/login" className={styles.signedOutButton}>
              <LogIn size={20} aria-hidden="true" />
              Sign In
            </Link>
          )}
        </div>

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
              {visibleEntries.length > 0 ? (
                <>
                  {visibleEntries.map(({ entry, pending }) => (
                    <div
                      key={entry.uri}
                      aria-busy={pending || undefined}
                      className={`${styles.feedItem} ${
                        isSettled(entry.uri) ? styles.settleItem : ''
                      } ${
                        newEntryUris.has(entry.uri) ? styles.newFeedItem : ''
                      } ${pending ? styles.pendingItem : ''}`}
                    >
                      <div className={styles.content}>
                        <div className={styles.contentLeft}>
                          <span className={styles.emoji} data-tone={toneFor(entry.uri)}>
                            {entry.emoji}
                          </span>
                          {pending ? (
                            // No handle is available for a record this tab just
                            // wrote, and linking to a profile that does not list
                            // it yet would be a dead end.
                            <span className={styles.authorSelf}>You</span>
                          ) : (
                            <Link
                              href={`/profile/${entry.authorHandle}`}
                              className={styles.authorLink}
                            >
                              @{entry.authorHandle}
                            </Link>
                          )}
                          <span className={styles.text}>{displayText(entry)}</span>
                        </div>
                        <div className={styles.contentRight}>
                          {pending ? (
                            <span className={styles.pendingLabel}>Posting...</span>
                          ) : (
                            <>
                              <span className={styles.timestamp}>
                                {formatRelativeTime(entry.createdAt)}
                              </span>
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
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}

                  <button
                    className={styles.loadMoreButton}
                    onClick={loadOlderEntries}
                    disabled={loadingMore || refreshing}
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
                </>
              ) : (
                <div className={styles.emptyState}>
                  <p>The bowl is empty — nobody has flushed recently.</p>
                  {/* No "above" in the copy below: from 1080px the composer is
                      a rail to the left of this feed, not a card over it. */}
                  {isAuthenticated ? (
                    <p>Be the first — post a flush.</p>
                  ) : (
                    <p>
                      <Link href="/auth/login">Log in</Link> and be the first to flush.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
