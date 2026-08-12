'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
// Both from leaf modules rather than from '@/lib/api-client', which re-exports
// them: that module imports the AT Protocol SDK at its top, so pulling a
// grapheme counter out of it shipped the whole SDK to every route rendering
// this component. Same definitions, no dependency.
import { SCOPE_UPGRADE_REQUIRED } from '@/lib/scope-error';
// MAX_REPLY_BYTES was a hand-copied 1000 here, with a comment asking for it to
// be imported once it was exported anywhere. Moving the limits into this module
// exported it, so this is now the same constant `createReply` throws on. It has
// to be on screen in some form: it is independent of the grapheme cap (240
// graphemes of ZWJ emoji is comfortably over 1000 bytes), so a composer showing
// only the grapheme count has a "why will it not send" state with nothing
// explaining it.
import { MAX_REPLY_BYTES, MAX_REPLY_GRAPHEMES, countGraphemes } from '@/lib/reply-limits';
import { formatRelativeTime } from '@/lib/time-utils';
import type { HydratedReply, StrongRef } from '@/lib/types/interactions';
import { useSignInHref } from '@/lib/useSignInHref';
import { Skeleton } from './Skeleton';
import styles from './ReplyThread.module.css';

interface ReplyThreadProps {
  root: StrongRef;
  replies: HydratedReply[];
  loading?: boolean;
  signedIn: boolean;
  onReply: (text: string, emoji: string | undefined, parent: StrongRef) => Promise<void>;
  onDelete?: (uri: string) => Promise<void>;
  viewerDid?: string | null;
  error?: string | null;
}

/**
 * Past this many UTF-16 code units the composer stops measuring precisely.
 *
 * `countGraphemes` materialises one array entry per grapheme, so a pasted
 * megabyte of log output would allocate a million of them on every keystroke
 * and freeze the tab. Anything this long is many times over both caps, and the
 * exact number has stopped being information the writer can use.
 */
const OVERSIZE_CODE_UNITS = 4 * MAX_REPLY_BYTES;

/**
 * Indentation stops here; deeper replies still render, flush with depth 4.
 *
 * A thread that keeps indenting reaches a one-word-per-line column at about
 * depth six on a phone. Capping costs the reader the ability to tell depth 5
 * from depth 4 by eye, which is why every reply past the cap says who it is
 * answering in words instead.
 */
const MAX_INDENT_DEPTH = 4;

/**
 * One class per indent step, listed rather than built as `styles['depth' + n]`:
 * a CSS module is typed as an index signature, so a name that does not exist in
 * the stylesheet type-checks and then renders as the string "undefined" in the
 * class attribute.
 */
const DEPTH_CLASSES: readonly string[] = [
  styles.depth0,
  styles.depth1,
  styles.depth2,
  styles.depth3,
  styles.depth4,
];

const SKELETON_ROWS = 3;

/** Enough of a DID to tell two authors apart without crowding the timestamp. */
const DID_VISIBLE_CHARS = 18;

/** How much of the replied-to text the composer echoes back. */
const TARGET_EXCERPT_CHARS = 60;

/**
 * Handles arrive from strangers' repos by way of Constellation and a `getRecord`
 * on their PDS, so they are untrusted like every other field: blank, containing
 * a slash, or the reserved `.invalid` TLD that atproto tooling stores for a
 * handle which failed bidirectional verification. Any of those interpolated
 * into `/profile/<handle>` is a link to a page that cannot load, so the row
 * shows the DID inertly instead of offering a dead end.
 */
const HANDLE_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

const encoder = new TextEncoder();

function linkableHandle(handle: string | null | undefined): string | null {
  if (typeof handle !== 'string') return null;
  const trimmed = handle.trim().replace(/^@/, '');
  if (!HANDLE_PATTERN.test(trimmed)) return null;
  if (trimmed.toLowerCase().endsWith('.invalid')) return null;
  return trimmed;
}

function shortenDid(did: string): string {
  if (typeof did !== 'string' || did === '') return 'unknown author';
  return did.length > DID_VISIBLE_CHARS ? `${did.slice(0, DID_VISIBLE_CHARS)}…` : did;
}

/** What to call this author in prose — in a button label, a heading, a banner. */
function authorName(reply: HydratedReply): string {
  const handle = linkableHandle(reply.authorHandle);
  return handle ? `@${handle}` : shortenDid(reply.authorDid);
}

/**
 * Pinned to en-US for the same reason every other number in this app is: the
 * string is produced during SSR and again while hydrating, and a host-locale
 * `toLocaleString()` groups digits differently between the two.
 */
function formatCount(count: number): string {
  return count.toLocaleString('en-US');
}

/**
 * `createdAt` is whatever the author's client wrote into the record. Handed a
 * blank or unparseable value, `formatRelativeTime` falls through every branch
 * to `toLocaleDateString()` and renders the literal string "Invalid Date", so
 * the timestamp is dropped instead.
 */
function parseTimestamp(value: string): Date | null {
  if (typeof value !== 'string' || value === '') return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > TARGET_EXCERPT_CHARS ? `${flat.slice(0, TARGET_EXCERPT_CHARS)}…` : flat;
}

type Measurement =
  | { oversize: true }
  | { oversize: false; graphemes: number; bytes: number };

function measure(text: string): Measurement {
  if (text.length > OVERSIZE_CODE_UNITS) return { oversize: true };
  return {
    oversize: false,
    // The exported counter, not a second `Intl.Segmenter` built here: this is
    // the same function that will reject the send, and a counter that disagrees
    // with its validator is its own bug. It also degrades to code points where
    // `Intl.Segmenter` is missing (older Safari, Firefox before 125), which a
    // local implementation would have to remember to do as well.
    graphemes: countGraphemes(text),
    bytes: encoder.encode(text).length,
  };
}

/** Unwrap a thrown value without asserting `any` on it. */
function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/**
 * The conversation under one flush.
 *
 * `replies` arrives from `/api/flush/replies` in pre-order tree order — every
 * reply immediately followed by its own subtree, siblings oldest first, orphans
 * last — and is rendered exactly as given. Sorting it here by `createdAt` or by
 * `depth` would flatten the thread: every nested reply would end up below the
 * whole block of top-level ones, indented under whichever reply happened to
 * precede it.
 */
export default function ReplyThread({
  root,
  replies,
  loading = false,
  signedIn,
  onReply,
  onDelete,
  viewerDid = null,
  error = null,
}: ReplyThreadProps) {
  // Sign-in prompts come back to the page they were pressed on.
  const signInHref = useSignInHref();
  const baseId = useId();
  const headingId = `${baseId}-heading`;
  const textareaId = `${baseId}-textarea`;
  const counterId = `${baseId}-counter`;
  const targetId = `${baseId}-target`;

  const [text, setText] = useState('');
  const [targetUri, setTargetUri] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [confirmingUri, setConfirmingUri] = useState<string | null>(null);
  const [deletingUri, setDeletingUri] = useState<string | null>(null);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  const rows = useMemo(() => {
    // Re-guarded because this is one `await res.json()` away from being whatever
    // a failed request left behind, and because the parent holds optimistic
    // replies alongside fetched ones: once Constellation indexes a reply the
    // user just wrote, the same URI can arrive twice, and duplicate React keys
    // are a reconciliation bug, not a cosmetic one.
    const source = Array.isArray(replies) ? replies : [];
    const seen = new Set<string>();
    const out: HydratedReply[] = [];
    for (const reply of source) {
      if (!reply || typeof reply.uri !== 'string' || reply.uri === '') continue;
      if (typeof reply.text !== 'string' || reply.text.trim() === '') continue;
      if (seen.has(reply.uri)) continue;
      seen.add(reply.uri);
      out.push(reply);
    }
    return out;
  }, [replies]);

  const byUri = useMemo(() => {
    const map = new Map<string, HydratedReply>();
    for (const reply of rows) map.set(reply.uri, reply);
    return map;
  }, [rows]);

  /**
   * The composer's target is derived, never stored as a `StrongRef`.
   *
   * The reply being answered can leave the list between the press and the send
   * — its author deletes it, or a refetch drops it — and a stored ref would
   * still point at it, writing a reply whose parent no longer exists. That
   * record is not an error anywhere: it is written successfully and then never
   * appears in the thread, because nothing links to a URI that is gone. Looking
   * the target up on every render means it silently falls back to the flush.
   */
  const targetReply = targetUri ? byUri.get(targetUri) ?? null : null;
  const parentRef: StrongRef = targetReply
    ? { uri: targetReply.uri, cid: targetReply.cid }
    : root;

  // Memoised on the text alone: the thread above re-renders whenever a reply
  // lands or a count refreshes, and segmenting the draft again on each of those
  // is work with no possible new answer.
  const measured = useMemo(() => measure(text), [text]);
  const trimmed = text.trim();
  const overGraphemes = !measured.oversize && measured.graphemes > MAX_REPLY_GRAPHEMES;
  const overBytes = !measured.oversize && measured.bytes > MAX_REPLY_BYTES;
  const blocked = measured.oversize || overGraphemes || overBytes;
  const canSubmit = signedIn && !busy && trimmed.length > 0 && !blocked;

  // The confirmation replaces the button the press came from, so without this
  // focus would drop to the body and the warning would go unannounced.
  useEffect(() => {
    if (confirmingUri) confirmRef.current?.focus();
  }, [confirmingUri]);

  const startReplyTo = (uri: string) => {
    setTargetUri(uri);
    setLocalError(null);
    textareaRef.current?.focus();
  };

  const cancelTarget = () => {
    setTargetUri(null);
    textareaRef.current?.focus();
  };

  const submit = async () => {
    if (busy) return;
    if (!canSubmit) {
      // Reply is dimmed with aria-disabled rather than disabled, so it still
      // takes the press that lands here. Sending focus to the field is what
      // makes the refusal legible: the reason is either the empty box or the
      // counter beside it, and the counter describes the textarea.
      textareaRef.current?.focus();
      return;
    }
    setBusy(true);
    setLocalError(null);
    try {
      // `emoji` is optional in the lexicon and this composer does not offer a
      // picker, so it is passed absent rather than defaulted: `createReply`
      // runs anything given here through `toReactionEmoji`, which would stamp
      // 🚽 onto every plain reply — a different record from the one that was
      // written.
      await onReply(trimmed, undefined, parentRef);
      // Only cleared on success. A failed send that also emptied the box would
      // lose what the user typed, and the commonest failure here is the scope
      // upgrade below, which is fixed and retried.
      setText('');
      setTargetUri(null);
    } catch (err) {
      setLocalError(messageOf(err, 'Could not post your reply. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submit();
  };

  const handleTextareaKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter inserts a newline, as it must in a multi-line field; the modifier
    // is the send, which is what every other composer on the platform does.
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void submit();
    }
  };

  const handleDelete = async (uri: string) => {
    if (!onDelete || deletingUri !== null) return;
    setDeletingUri(uri);
    setLocalError(null);
    try {
      await onDelete(uri);
      setConfirmingUri(null);
      // The row that held focus is about to leave the document. Without
      // somewhere to send it, focus lands on <body> and a screen reader user
      // is returned to the top of the page with no announcement of what
      // happened.
      headingRef.current?.focus();
    } catch (err) {
      setLocalError(messageOf(err, 'Could not delete that reply. Please try again.'));
    } finally {
      setDeletingUri(null);
    }
  };

  const shownError = localError ?? error ?? null;
  const isScopeUpgrade = shownError === SCOPE_UPGRADE_REQUIRED;
  const plainError = shownError && !isScopeUpgrade ? shownError : null;

  const blockedMessage = measured.oversize
    ? 'That is far too long to send.'
    : overGraphemes
      ? `${formatCount(measured.graphemes - MAX_REPLY_GRAPHEMES)} over the ${formatCount(
          MAX_REPLY_GRAPHEMES,
        )} character limit.`
      : overBytes
        ? 'Too long to send. Emoji count for several characters each.'
        : null;

  const counterText = measured.oversize
    ? `Over ${formatCount(MAX_REPLY_GRAPHEMES)}`
    : `${formatCount(measured.graphemes)} / ${formatCount(MAX_REPLY_GRAPHEMES)}`;

  const describedBy = [counterId, targetReply ? targetId : null].filter(Boolean).join(' ');

  // Skeletons only replace the list when there is nothing to replace it with.
  // The permalink page refetches the thread after every write, and swapping a
  // read conversation for placeholders each time is worse than a moment of
  // slightly stale text.
  const showSkeletons = loading && rows.length === 0;

  return (
    <section
      className={styles.card}
      aria-labelledby={headingId}
      aria-busy={loading ? true : undefined}
    >
      <h2 id={headingId} ref={headingRef} tabIndex={-1} className={styles.heading}>
        <span className={styles.headingEmoji} aria-hidden="true">
          💬
        </span>
        {/* Counts the rows actually rendered rather than any server total, so
            the number and the list under it cannot disagree while Constellation
            catches up with a reply that is already on screen. */}
        {rows.length === 0
          ? 'Replies'
          : `${formatCount(rows.length)} ${rows.length === 1 ? 'reply' : 'replies'}`}
      </h2>

      {showSkeletons ? (
        <>
          {/* The skeletons are aria-hidden, so the wait is announced here. */}
          <span role="status" className={styles.visuallyHidden}>
            Loading replies
          </span>
          <ul className={styles.list} aria-hidden="true">
            {Array.from({ length: SKELETON_ROWS }, (_, index) => (
              <li key={index} className={styles.item}>
                <span className={styles.skeletonHeader}>
                  <Skeleton width="7rem" height="0.9rem" />
                  <Skeleton width="3.5rem" height="0.8rem" />
                </span>
                <Skeleton width="100%" height="0.9rem" />
                <Skeleton width="70%" height="0.9rem" />
              </li>
            ))}
          </ul>
        </>
      ) : rows.length === 0 ? (
        <p className={styles.empty}>
          {signedIn
            ? 'No replies yet. Say something.'
            : 'No replies yet.'}
        </p>
      ) : (
        // role="list" restores the semantics Safari and VoiceOver drop from a
        // <ul> whose list-style is none, which is every list in this codebase.
        <ul className={styles.list} role="list">
          {rows.map((reply) => {
            const rawDepth = reply.depth;
            const depth =
              typeof rawDepth === 'number' && Number.isFinite(rawDepth) && rawDepth > 0
                ? Math.floor(rawDepth)
                : 0;
            const indent = Math.min(depth, MAX_INDENT_DEPTH);
            const handle = linkableHandle(reply.authorHandle);
            const name = authorName(reply);
            const created = parseTimestamp(reply.createdAt);
            const mine =
              typeof viewerDid === 'string' && viewerDid !== '' && reply.authorDid === viewerDid;
            const canDelete = typeof onDelete === 'function' && mine;
            const confirming = confirmingUri === reply.uri;
            const deleting = deletingUri === reply.uri;
            // `emoji` is optional and comes from someone else's client, where
            // nothing enforced the lexicon's `maxGraphemes: 1`. Measured with
            // the shared counter rather than `.length`, which would let a
            // single 👨‍👩‍👧‍👦 through as eleven and reject it.
            const emoji =
              typeof reply.emoji === 'string' &&
              reply.emoji !== '' &&
              countGraphemes(reply.emoji) === 1
                ? reply.emoji
                : null;
            // Only past the indent cap, where the layout has stopped saying it.
            const parent = depth > MAX_INDENT_DEPTH ? byUri.get(reply.parentUri) : undefined;

            return (
              <li
                key={reply.uri}
                className={`${styles.item} ${DEPTH_CLASSES[indent]}`}
                aria-current={targetUri === reply.uri ? 'true' : undefined}
              >
                <div className={styles.itemHeader}>
                  {handle ? (
                    <Link
                      href={`/profile/${encodeURIComponent(handle)}`}
                      className={styles.author}
                      title={`@${handle}`}
                    >
                      {/* CSS truncates this span, not the DOM text, so the
                          link's accessible name is still the whole handle. */}
                      <span className={styles.authorText}>@{handle}</span>
                    </Link>
                  ) : (
                    <span className={styles.authorInert} title={reply.authorDid || undefined}>
                      <span className={styles.authorText}>{shortenDid(reply.authorDid)}</span>
                    </span>
                  )}
                  {created && (
                    <>
                      <span className={styles.dot} aria-hidden="true">
                        ·
                      </span>
                      <time
                        className={styles.time}
                        dateTime={created.toISOString()}
                        title={`${created.toISOString().slice(0, 10)} (UTC)`}
                      >
                        {formatRelativeTime(created.toISOString())}
                      </time>
                    </>
                  )}
                  {mine && <span className={styles.youBadge}>You</span>}
                </div>

                {parent && (
                  <p className={styles.replyingTo}>
                    Replying to <span className={styles.replyingToName}>{authorName(parent)}</span>
                  </p>
                )}

                <p className={styles.text}>
                  {emoji && (
                    <span className={styles.textEmoji} aria-hidden="true">
                      {emoji}
                    </span>
                  )}
                  {reply.text}
                </p>

                <div className={styles.actions}>
                  {signedIn ? (
                    <button
                      type="button"
                      className={styles.action}
                      aria-label={`Reply to ${name}`}
                      onClick={() => startReplyTo(reply.uri)}
                    >
                      Reply
                    </button>
                  ) : (
                    <Link
                      href={signInHref}
                      className={styles.action}
                      aria-label={`Sign in to reply to ${name}`}
                    >
                      Sign in to reply
                    </Link>
                  )}

                  {canDelete &&
                    (confirming ? (
                      <span className={styles.confirm}>
                        <span className={styles.confirmText}>Delete this reply?</span>
                        {/* Two "Cancel"s can be on screen at once — this one
                            and the composer's — and a reader pulling up a list
                            of buttons gets them without the sentence beside
                            them. */}
                        <button
                          type="button"
                          className={styles.action}
                          aria-label="Keep this reply"
                          aria-disabled={deleting || undefined}
                          onClick={() => {
                            if (deleting) return;
                            setConfirmingUri(null);
                          }}
                        >
                          Cancel
                        </button>
                        {/* aria-disabled, not disabled: this is the button the
                            press came from, and a focused element that gains
                            the disabled attribute is blurred by the browser —
                            focus would drop to <body> for the length of the
                            delete. `handleDelete` turns away the second
                            press. */}
                        <button
                          type="button"
                          ref={confirmRef}
                          className={styles.destructive}
                          aria-label="Yes, delete this reply"
                          aria-disabled={deleting || undefined}
                          onClick={() => void handleDelete(reply.uri)}
                        >
                          {deleting ? 'Deleting…' : 'Yes, delete'}
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className={styles.action}
                        aria-label={`Delete your reply${created ? ` from ${formatRelativeTime(created.toISOString())}` : ''}`}
                        onClick={() => setConfirmingUri(reply.uri)}
                      >
                        Delete
                      </button>
                    ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {signedIn ? (
        <form className={styles.composer} onSubmit={handleSubmit}>
          {/* Always in the DOM, holding the current target as text. Pressing
              "Reply" on a row moves focus into a field that is already focused
              half the time, so nothing about the retarget is announced —
              changing the contents of a region that was there all along is.
              (Putting role="status" on the banner below instead would create
              the region and its first message in the same commit, which is
              usually not announced at all.) */}
          <span role="status" className={styles.visuallyHidden}>
            {targetReply ? `Replying to ${authorName(targetReply)}` : ''}
          </span>

          {targetReply && (
            <div className={styles.target}>
              <p className={styles.targetText} id={targetId}>
                Replying to{' '}
                <span className={styles.targetName}>{authorName(targetReply)}</span>
                <span className={styles.targetQuote}>&ldquo;{excerpt(targetReply.text)}&rdquo;</span>
              </p>
              <button
                type="button"
                className={styles.action}
                aria-label={`Stop replying to ${authorName(targetReply)}`}
                onClick={cancelTarget}
              >
                Cancel
              </button>
            </div>
          )}

          <label htmlFor={textareaId} className={styles.composerLabel}>
            {targetReply ? `Your reply to ${authorName(targetReply)}` : 'Add a reply'}
          </label>
          <textarea
            id={textareaId}
            ref={textareaRef}
            className={`${styles.textarea} ${blocked ? styles.textareaOver : ''}`}
            value={text}
            rows={3}
            placeholder="Say something"
            // readOnly rather than disabled while the reply is in flight: the
            // field has focus at that moment (the user pressed Ctrl+Enter in
            // it), and disabling a focused element blurs it to <body>. readOnly
            // stops the editing without moving the caret out of the composer.
            readOnly={busy}
            aria-describedby={describedBy}
            aria-invalid={blocked || undefined}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={handleTextareaKeyDown}
          />

          <div className={styles.composerFooter}>
            {/* Deliberately not a live region. It changes on every keystroke,
                and a region that re-reads "37 / 240" after each letter talks
                over the typing it is meant to support. aria-describedby on the
                field is what makes it available — read on focus, and on demand
                after that — while the one message that has to interrupt, the
                reason send is off, is in the alert below. */}
            <p
              id={counterId}
              className={`${styles.counter} ${blocked ? styles.counterOver : ''}`}
            >
              {counterText}
            </p>
            <button
              type="submit"
              className={styles.submit}
              aria-disabled={!canSubmit || undefined}
            >
              {busy ? 'Posting…' : 'Reply'}
            </button>
          </div>

          {/* Rendered whether or not it has anything in it: a live region
              created in the same commit as its first message is usually not
              announced. */}
          <div role="alert">
            {blockedMessage && (
              <p className={styles.blocked}>
                <span aria-hidden="true">⚠</span> {blockedMessage}
              </p>
            )}
          </div>
        </form>
      ) : (
        <p className={styles.signedOut}>
          <Link href={signInHref} className={styles.signInLink}>
            Sign in
          </Link>{' '}
          to join the thread. Replies live in your own Atmosphere account, so they are
          yours to delete.
        </p>
      )}

      <div role="status">
        {isScopeUpgrade && (
          <div className={styles.notice}>
            <p className={styles.noticeTitle}>
              <span aria-hidden="true">🔑</span> Sign out and back in to enable replies
            </p>
            <p className={styles.noticeBody}>
              Replies are new, and permission to write them is fixed when you sign in. Your session
              predates them, so your server is refusing to store one until you authorise again.
              Nothing you have posted is affected.
            </p>
            <Link href={signInHref} className={styles.noticeLink}>
              Sign in again
            </Link>
          </div>
        )}
      </div>
      <div role="alert">{plainError && <p className={styles.error}>{plainError}</p>}</div>
    </section>
  );
}
