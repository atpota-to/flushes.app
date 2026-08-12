'use client';

import { useId, type JSX } from 'react';
import Link from 'next/link';
import { Skeleton } from './Skeleton';
import { formatRelativeTime } from '@/lib/time-utils';
import type { FlushBuddy } from '@/lib/types/stats';
import styles from './FlushBuddies.module.css';

interface FlushBuddiesProps {
  buddies: FlushBuddy[];
  loading?: boolean;
}

/**
 * The window `get_flusher_profile_stats` joins on, restated here because the
 * list is unreadable without it: "synced 7 times" says nothing at all until the
 * reader knows what one sync is, and there is nowhere else in the UI that could
 * tell them. The SQL owns the number — this is the copy that has to change with
 * it.
 */
const BUDDY_WINDOW_MINUTES = 5;

/**
 * Three placeholder rows, not the five the RPC caps at. Real results land
 * anywhere from zero to five, so a middling placeholder moves the content below
 * this card the least in either direction when the fetch resolves.
 */
const SKELETON_ROWS = 3;

/**
 * How much of a DID stays on screen. `did:plc:` is eight of these, leaving ten
 * characters of the identifier — enough to tell two buddies apart and short
 * enough that it never competes with the sync count for the row.
 */
const DID_VISIBLE_CHARS = 18;

/**
 * A handle becomes a link only when it could actually resolve to a page.
 *
 * `handle` is `max(b2.handle)` over rows a firehose consumer outside this repo
 * mirrored, which makes it untrusted input like every other column: it can be
 * blank, it can carry a slash, and atproto tooling stores the reserved
 * `.invalid` TLD (RFC 2606) for a handle that failed bidirectional
 * verification. Any of those interpolated into `/profile/<handle>` is a link to
 * a page that cannot load, so the row falls back to the DID rather than offer a
 * dead end.
 */
const HANDLE_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

function linkableHandle(handle: string | null): string | null {
  if (typeof handle !== 'string') return null;
  const trimmed = handle.trim().replace(/^@/, '');
  if (!HANDLE_PATTERN.test(trimmed)) return null;
  if (trimmed.toLowerCase().endsWith('.invalid')) return null;
  return trimmed;
}

function shortenDid(did: string): string {
  return did.length > DID_VISIBLE_CHARS ? `${did.slice(0, DID_VISIBLE_CHARS)}…` : did;
}

/**
 * The RPC returns jsonb, so the `number` in `FlushBuddy` is a claim nothing
 * checks at runtime: a key the SQL did not emit arrives as `undefined` and
 * renders "synced undefined times". Same guard `computeAchievements` and
 * `StreakBadge` apply to the counts they are handed.
 */
function safeSyncCount(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * Pinned to en-US, like the streak, milestone and graph labels: this string is
 * produced once during SSR and again while hydrating, and a host-locale
 * `toLocaleString()` groups digits differently between the two, which React
 * reports as a mismatch and recovers from by throwing the markup away.
 */
function formatCount(count: number): string {
  return count.toLocaleString('en-US');
}

/**
 * `lastSyncAt` comes out of the same jsonb, and `formatRelativeTime` has no
 * guard of its own — handed a blank or unparseable value it falls through every
 * branch to `toLocaleDateString()` and renders the literal string "Invalid
 * Date". The meta line is dropped instead.
 */
function parseTimestamp(value: string): Date | null {
  if (typeof value !== 'string' || value === '') return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * A row is renderable when it can name someone *and* say how often it happened.
 *
 * The count is the entire claim the row makes, so a row without one has nothing
 * to say: `having count(*) >= 2` means the RPC can never produce "synced 0
 * times", and printing it would be showing the reader a number the database
 * does not believe. A row with neither a usable handle nor a DID cannot be
 * pointed at at all.
 */
function isRenderable(buddy: FlushBuddy): boolean {
  const hasIdentity =
    (typeof buddy?.did === 'string' && buddy.did !== '') || linkableHandle(buddy?.handle) !== null;
  return hasIdentity && safeSyncCount(buddy?.syncCount) > 0;
}

function BuddyRow({ buddy }: { buddy: FlushBuddy }): JSX.Element {
  const handle = linkableHandle(buddy.handle);
  const syncs = safeSyncCount(buddy.syncCount);
  const lastSync = parseTimestamp(buddy.lastSyncAt);

  return (
    <li className={styles.row}>
      <p className={styles.line}>
        {handle ? (
          <Link
            href={`/profile/${encodeURIComponent(handle)}`}
            className={styles.handle}
            title={`@${handle}`}
          >
            {/* CSS truncates this span, not the DOM text, so the link's
                accessible name is still the whole handle. */}
            <span className={styles.identityText}>@{handle}</span>
          </Link>
        ) : (
          <span className={styles.did} title={buddy.did || undefined}>
            <span className={styles.identityText}>{shortenDid(buddy.did)}</span>
          </span>
        )}
        <span className={styles.dash} aria-hidden="true">
          ·
        </span>
        <span className={styles.sync}>
          {syncs === 1 ? (
            'synced once'
          ) : (
            <>
              synced <span className={styles.count}>{formatCount(syncs)}</span> times
            </>
          )}
        </span>
      </p>

      {/* Only rendered when it has something in it; an empty <p> is a gap under
          every row that has a handle and a bad timestamp. */}
      {(!handle || lastSync) && (
        <p className={styles.meta}>
          {/* Says why this row is not a link, so "not clickable" is not left to
              the colour difference between the accent and the body text.
              Covers all three ways `linkableHandle` rejects one — absent,
              malformed, or the `.invalid` placeholder — none of which is a
              handle anything could verify. */}
          {!handle && <span>No verified handle</span>}
          {!handle && lastSync && (
            <span className={styles.separator} aria-hidden="true">
              ·
            </span>
          )}
          {/* The app's one relative-time helper, on purpose: the feed and the
              profile list already say "3d ago" this way and a second formatter
              here would be a second opinion about what "1w" means. Past five
              weeks it falls back to a host-locale date, where 6/29/2025 is
              ambiguous to most of the world — hence the unambiguous UTC day on
              the <time> element carrying it. */}
          {lastSync && (
            <span>
              Last sync{' '}
              <time
                dateTime={lastSync.toISOString()}
                title={`${lastSync.toISOString().slice(0, 10)} (UTC)`}
              >
                {formatRelativeTime(lastSync.toISOString())}
              </time>
            </span>
          )}
        </p>
      )}
    </li>
  );
}

/**
 * The people this profile keeps flushing alongside.
 *
 * The explanation is not decoration and is not a tooltip: without it the card
 * is a list of strangers beside a number with no unit. It stays on screen in
 * every state, including the empty and loading ones, where it is the only thing
 * the card has to say.
 *
 * Ordering is the RPC's (descending by sync count) and is not re-sorted here.
 */
export default function FlushBuddies({ buddies, loading = false }: FlushBuddiesProps) {
  const headingId = useId();

  // Re-guarded because this is one `await res.json()` away from being whatever
  // a failed request left behind; `.filter` on a non-array throws and takes the
  // whole profile page down with it.
  const rows = (Array.isArray(buddies) ? buddies : []).filter(isRenderable);

  return (
    <section
      className={styles.card}
      aria-labelledby={headingId}
      aria-busy={loading ? true : undefined}
    >
      <h2 id={headingId} className={styles.heading}>
        <span className={styles.headingEmoji} aria-hidden="true">
          🤝
        </span>
        Flush buddies
      </h2>

      <p className={styles.explainer}>
        A buddy is someone whose flushes keep landing within {BUDDY_WINDOW_MINUTES} minutes of this
        profile&rsquo;s. Once is a coincidence; twice or more is a habit.
      </p>

      {loading ? (
        <>
          {/* The skeletons are aria-hidden, so the wait is announced here. */}
          <span role="status" className={styles.visuallyHidden}>
            Loading flush buddies
          </span>
          <ul className={styles.list} aria-hidden="true">
            {Array.from({ length: SKELETON_ROWS }, (_, index) => (
              <li key={index} className={styles.row}>
                <span className={styles.skeletonRow}>
                  <Skeleton width="9rem" height="1rem" />
                  <Skeleton width="7rem" height="1rem" />
                </span>
                <Skeleton width="6rem" height="0.85rem" />
              </li>
            ))}
          </ul>
        </>
      ) : rows.length === 0 ? (
        <p className={styles.empty}>
          No regular sync-ups yet. It takes two near-simultaneous flushes with the same person
          before anyone turns up here.
        </p>
      ) : (
        // role="list" restores the semantics Safari and VoiceOver drop from a
        // <ul> whose list-style is none, which is every list in this codebase.
        <ul className={styles.list} role="list">
          {rows.map((buddy, index) => (
            <BuddyRow key={buddy.did || buddy.handle || String(index)} buddy={buddy} />
          ))}
        </ul>
      )}
    </section>
  );
}
