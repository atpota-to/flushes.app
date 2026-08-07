'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import styles from './FeedbackComposer.module.css';
import { useAuth } from '@/lib/auth-context';
import { SCOPE_UPGRADE_REQUIRED } from '@/lib/scope-error';
import { countGraphemes } from '@/lib/reply-limits';
import {
  COMPOSE_BODY_PLACEHOLDER,
  COMPOSE_TITLE_PLACEHOLDER,
  SIGNED_OUT_PROMPT,
  type BoardSpace,
} from '@/lib/feedback';
import { LIMITS, withinLimit } from '@/lib/userinput';

/**
 * The box you file a suggestion in.
 *
 * Collapsed to a single line until it is focused, which is the shape a board
 * wants: the page is for reading other people's suggestions, and a three-field
 * form permanently open at the top of it pushes the actual content below the
 * fold in exchange for a form most visitors will never use.
 *
 * ## Three ways this can be unavailable, and three different things to say
 *
 * Signed out, an old session, and no board at all are separate states with
 * separate remedies, and a composer that renders one disabled box for all three
 * tells nobody anything. Signed out gets a link to sign in; a session issued
 * before `/feedback` existed — which is every session in the wild, since this
 * is a new grant — gets the reauthorize button, which is one trip to their own
 * server rather than the sign-out-and-back-in this app used to have to ask for;
 * and no board is not the visitor's problem and the page says so above this.
 */
export default function FeedbackComposer({
  space,
  onPosted,
}: {
  space: BoardSpace;
  /** Called with the new record so the board can show it without re-fetching. */
  onPosted: (posted: { uri: string; cid: string; title: string; body: string; tags: string[] }) => void;
}) {
  const { isAuthenticated, session, reauthorize } = useAuth();

  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const titleLength = countGraphemes(title);
  // Both halves of the lexicon cap, via the same function the write path uses.
  // The counter below shows the grapheme one because that is the number a
  // person can see themselves approaching; the byte one only bites on a title
  // that is mostly emoji, and there the button simply stays off rather than the
  // write failing after the press.
  const overLimit = !withinLimit(title, LIMITS.discussionTitle);
  const canSubmit = title.trim().length > 0 && !overLimit && !busy;

  const reset = () => {
    setTitle('');
    setBody('');
    setTags([]);
    setOpen(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!session || !canSubmit) return;

    setBusy(true);
    setError(null);

    try {
      // Loaded on submit rather than imported at the top: this component is on
      // the board, which most people arrive at signed out, and the atproto SDK
      // is ~130 kB that only matters once somebody presses this.
      const { createDiscussion } = await import('@/lib/feedback-client');
      const posted = await createDiscussion(session, {
        space: { uri: space.uri, cid: space.cid },
        title: title.trim(),
        body: body.trim(),
        tags,
        allowedTags: space.tags,
      });

      onPosted({ ...posted, title: title.trim(), body: body.trim(), tags });
      reset();
    } catch (submitError) {
      setError(
        submitError instanceof Error && submitError.message
          ? submitError.message
          : 'Could not post that. Try again in a moment.',
      );
    } finally {
      setBusy(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className={styles.signedOut}>
        <p className={styles.signedOutText}>{SIGNED_OUT_PROMPT}</p>
        <Link href="/login" className={styles.signInButton} data-sound="bright">
          Sign in
        </Link>
      </div>
    );
  }

  const needsUpgrade = error === SCOPE_UPGRADE_REQUIRED;

  return (
    <form className={styles.composer} onSubmit={submit}>
      <input
        type="text"
        className={styles.titleField}
        value={title}
        placeholder={COMPOSE_TITLE_PLACEHOLDER}
        maxLength={LIMITS.discussionTitle.bytes}
        onChange={(event) => setTitle(event.target.value)}
        onFocus={() => setOpen(true)}
        disabled={busy}
        aria-label="What should change?"
      />

      {/* The rest appears on focus and stays until the form is submitted or
          cleared. Not animated open: the fields below shift the whole board
          down, and a height transition on that is motion applied to everything
          the reader was looking at rather than to the thing that changed. */}
      {open && (
        <>
          <textarea
            className={styles.bodyField}
            value={body}
            placeholder={COMPOSE_BODY_PLACEHOLDER}
            rows={4}
            onChange={(event) => setBody(event.target.value)}
            disabled={busy}
            aria-label="Any detail that would help"
          />

          {space.tags.length > 0 && (
            <fieldset className={styles.tags}>
              <legend className={styles.tagsLegend}>What kind of thing is this?</legend>
              {space.tags.map((tag) => {
                const picked = tags.includes(tag.value);
                return (
                  <button
                    key={tag.value}
                    type="button"
                    className={`${styles.tagButton} ${picked ? styles.tagPicked : ''}`}
                    aria-pressed={picked}
                    data-sound="tap"
                    onClick={() =>
                      setTags((current) =>
                        picked
                          ? current.filter((value) => value !== tag.value)
                          : // Capped here as well as in the write path, so the
                            // eighth press does nothing visible rather than
                            // being silently dropped on submit.
                            current.length >= LIMITS.discussionTags
                            ? current
                            : [...current, tag.value],
                      )
                    }
                  >
                    {tag.label}
                  </button>
                );
              })}
            </fieldset>
          )}

          <div className={styles.actions}>
            {/* Only from three-quarters of the way to the limit. A counter that
                is always on screen is a thing to worry about while writing a
                sentence that will not get near it. */}
            <span className={`${styles.counter} ${overLimit ? styles.counterOver : ''}`}>
              {titleLength > LIMITS.discussionTitle.graphemes * 0.75 &&
                `${titleLength}/${LIMITS.discussionTitle.graphemes}`}
            </span>

            <button type="button" className={styles.cancel} data-sound="tap" onClick={reset}>
              Cancel
            </button>

            <button
              type="submit"
              className={styles.submit}
              data-sound="bright"
              disabled={!canSubmit}
            >
              {busy ? 'Posting…' : 'Post it'}
            </button>
          </div>
        </>
      )}

      {/* role="alert" so a failure is announced: the button returns to its
          resting state on both outcomes, and without this the only difference
          between a post that worked and one that did not is text appearing
          somewhere below the fold. */}
      <div role="alert">
        {needsUpgrade ? (
          <div className={styles.notice}>
            <p className={styles.noticeTitle}>
              <span aria-hidden="true">🔑</span> One more permission
            </p>
            <p className={styles.noticeBody}>
              The feedback board writes to a collection your session was not authorised for —
              it did not exist when you signed in. Approving it at your own server takes one
              trip and nothing you have posted is affected.
            </p>
            <button
              type="button"
              className={styles.noticeButton}
              data-sound="bright"
              onClick={() => {
                // Resolves by navigating away, so nothing after this runs on
                // the success path; the catch is the one case where this page
                // is still on screen afterwards.
                reauthorize('/feedback').catch(() =>
                  setError('Could not reach your server. Try again in a moment.'),
                );
              }}
            >
              Approve it
            </button>
          </div>
        ) : (
          error && <p className={styles.error}>{error}</p>
        )}
      </div>
    </form>
  );
}
