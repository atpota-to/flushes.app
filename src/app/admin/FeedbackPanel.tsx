'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import type { OAuthSession } from '@atproto/oauth-client-browser';
import styles from './admin.module.css';
import { errorMessage } from '@/lib/fetch-json';
import { SCOPE_UPGRADE_REQUIRED } from '@/lib/scope-error';
import {
  BOARD_TITLE,
  DEFAULT_SPACE_DESCRIPTION,
  DEFAULT_SPACE_NAME,
  DEFAULT_SPACE_TAGS,
  discussionPath,
  type BoardItem,
  type BoardResponse,
  type BoardSpace,
} from '@/lib/feedback';
import { STATUS_META, STATUS_STATES, type SpaceTag, type StatusState } from '@/lib/userinput';

/**
 * The feedback board: opening it, editing it, and answering what people file.
 *
 * Two things, and the split between them is the same one the rest of /admin
 * draws. The first is a record about *this site* — the space, its name, its tag
 * vocabulary — and is edited like the fundraiser figures: a form, prefilled
 * with what is published, that replaces it.
 *
 * The second is a claim about somebody else's suggestion, in the same family as
 * a donor verification, and is treated with the same care. A status is a public
 * statement in this account's repo saying that a named person's request is
 * planned, or shipped, or not going to happen — and the person who filed it
 * will read it. So the note field is next to the state, every time, rather than
 * being an advanced option: "Not doing this" with no reason attached is worse
 * than saying nothing at all, and the fastest way to make that the norm is to
 * make the reason optional-looking.
 *
 * Statuses are appended rather than replaced (`createRecord`, not `putRecord`),
 * so this panel writes history and never rewrites it. The board reads the
 * newest one; the older ones stay in the repo, which on a board where somebody
 * was told "planned" and later told otherwise is the most useful thing there.
 *
 * The gate above this in page.tsx is a UI gate and nothing more — see that
 * file's header. `putSpace` and `setStatus` both refuse to run as anybody but
 * the site's own account, and the PDS refuses regardless.
 */

interface FeedbackPanelProps {
  /** The signed-in session, already checked to be the site's own account. */
  session: OAuthSession;
}

/** The tag list as one editable field: `value:Label`, one per line. */
function formatTags(tags: readonly SpaceTag[]): string {
  return tags.map((tag) => (tag.label === tag.value ? tag.value : `${tag.value}:${tag.label}`)).join('\n');
}

/**
 * That field back into tags.
 *
 * A line with no colon is a tag whose label is its own value, which is the
 * common case and should not need punctuation. A line with one is `value:Label`.
 * Blank lines are skipped rather than becoming empty tags — this is a textarea,
 * and a trailing newline is what everybody's finger leaves behind.
 */
function parseTags(raw: string): SpaceTag[] {
  const tags: SpaceTag[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf(':');
    const value = (separator === -1 ? trimmed : trimmed.slice(0, separator)).trim();
    const label = (separator === -1 ? trimmed : trimmed.slice(separator + 1)).trim();
    if (!value || tags.some((tag) => tag.value === value)) continue;
    tags.push({ value, label: label || value });
  }
  return tags;
}

export default function FeedbackPanel({ session }: FeedbackPanelProps) {
  const [space, setSpace] = useState<BoardSpace | null>(null);
  const [items, setItems] = useState<BoardItem[]>([]);
  const [reading, setReading] = useState(true);
  const [readError, setReadError] = useState<string | null>(null);

  const [name, setName] = useState(DEFAULT_SPACE_NAME);
  const [description, setDescription] = useState(DEFAULT_SPACE_DESCRIPTION);
  const [tagText, setTagText] = useState(formatTags(DEFAULT_SPACE_TAGS));

  const [savingSpace, setSavingSpace] = useState(false);
  const [spaceError, setSpaceError] = useState<string | null>(null);
  const [spaceSaved, setSpaceSaved] = useState<string | null>(null);

  /** Which suggestion the status form is open on, if any. */
  const [answering, setAnswering] = useState<string | null>(null);
  const [state, setState] = useState<StatusState>('planned');
  const [note, setNote] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusSaved, setStatusSaved] = useState<string | null>(null);

  /**
   * Read the board through the public route rather than out of the repo.
   *
   * The one screen that must not lie about what the site shows is this one, and
   * what the site shows is whatever `/api/feedback/board` answers — including
   * its content filter and its candidate ceiling. Listing the repo instead
   * would show suggestions here that no visitor can see, and would not show the
   * counts at all.
   */
  const load = useCallback(async (signal?: AbortSignal) => {
    setReading(true);
    setReadError(null);
    try {
      // Past the CDN copy: whoever is standing here has usually just written
      // something and is looking to see whether it took.
      const response = await fetch(`/api/feedback/board?limit=60&_t=${Date.now()}`, {
        cache: 'no-store',
        signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = (await response.json()) as BoardResponse;

      setSpace(body.space);
      setItems(body.items);

      if (body.space) {
        setName(body.space.name);
        setDescription(body.space.description ?? '');
        setTagText(formatTags(body.space.tags));
      }
      if (!body.indexAvailable) {
        setReadError('The index did not answer, so this list may be short or empty.');
      }
    } catch (error) {
      if (signal?.aborted) return;
      setReadError(errorMessage(error));
    } finally {
      if (!signal?.aborted) setReading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const saveSpace = async (event: FormEvent) => {
    event.preventDefault();
    setSavingSpace(true);
    setSpaceError(null);
    setSpaceSaved(null);

    try {
      const { putSpace } = await import('@/lib/feedback-client');
      // The rkey of the existing record, so this replaces it. Absent when there
      // is no board yet, which is the only path that creates one — there is no
      // control on this panel that makes a second space.
      const rkey = space ? space.uri.split('/').pop() : undefined;

      await putSpace(session, {
        rkey,
        name,
        description,
        tags: parseTags(tagText),
      });

      setSpaceSaved(space ? 'Board updated.' : 'Board opened.');
      await load();
    } catch (error) {
      setSpaceError(errorMessage(error));
    } finally {
      setSavingSpace(false);
    }
  };

  const saveStatus = async (item: BoardItem) => {
    setSavingStatus(true);
    setStatusError(null);
    setStatusSaved(null);

    try {
      const { setStatus } = await import('@/lib/feedback-client');
      await setStatus(session, {
        subject: { uri: item.uri, cid: item.cid },
        state,
        note,
      });

      setStatusSaved(`Marked “${item.title}” as ${STATUS_META[state].label.toLowerCase()}.`);
      setAnswering(null);
      setNote('');
      await load();
    } catch (error) {
      setStatusError(errorMessage(error));
    } finally {
      setSavingStatus(false);
    }
  };

  const scopeMissing = spaceError === SCOPE_UPGRADE_REQUIRED || statusError === SCOPE_UPGRADE_REQUIRED;

  return (
    <>
      <form className={styles.panel} onSubmit={saveSpace}>
        <h2 className={styles.panelTitle}>{BOARD_TITLE}</h2>

        <p className={styles.muted}>
          {space ? (
            <>
              The board is open at <Link href="/feedback">/feedback</Link>. It is an{' '}
              <code>app.userinput.space</code> record in this account&rsquo;s repo, which means the
              same board is readable on{' '}
              <a href="https://userinput.app" target="_blank" rel="noopener noreferrer">
                userinput.app
              </a>{' '}
              and a suggestion filed there shows up here.
            </>
          ) : (
            <>
              There is no board yet, so <Link href="/feedback">/feedback</Link> says it is not open.
              Writing the record below opens it. Nothing else has to happen — the page finds the
              space by looking in this account&rsquo;s repo.
            </>
          )}
        </p>

        <div className={styles.fields}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Name</span>
            <input
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={savingSpace}
            />
          </label>

          <label className={styles.field}>
            <span className={styles.fieldLabel}>Description</span>
            <input
              type="text"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              disabled={savingSpace}
            />
          </label>
        </div>

        <label className={styles.field} style={{ width: '100%' }}>
          <span className={styles.fieldLabel}>Tags, one per line</span>
          <textarea
            rows={6}
            value={tagText}
            onChange={(event) => setTagText(event.target.value)}
            disabled={savingSpace}
            spellCheck={false}
          />
        </label>

        <p className={styles.muted}>
          One tag per line. <code>bug</code> on its own is a tag called &ldquo;bug&rdquo;;{' '}
          <code>a11y:Accessibility</code> stores <code>a11y</code> on the record and shows
          &ldquo;Accessibility&rdquo;. Removing a tag from this list does not touch the suggestions
          already filed under it — those keep their tag and stay filterable.
        </p>

        <button type="submit" className={styles.save} disabled={savingSpace || !name.trim()}>
          {savingSpace ? 'Saving…' : space ? 'Update the board' : 'Open the board'}
        </button>

        <div role="alert">
          {spaceError && !scopeMissing && <p className={styles.error}>{spaceError}</p>}
        </div>
        <div role="status">{spaceSaved && <p className={styles.success}>{spaceSaved}</p>}</div>
      </form>

      {scopeMissing && (
        <p className={styles.error}>
          This session was issued before the feedback collections were in the scope Flushes asks
          for, so your server is refusing to store the record. Sign out and back in, or approve the
          wider grant from <Link href="/settings">Settings</Link>. Nothing already published is
          affected.
        </p>
      )}

      {space && (
        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>Answering</h2>

          <p className={styles.muted}>
            The newest status wins and the older ones stay in the repo, so this writes history
            rather than replacing it. The note is what the person who filed the suggestion actually
            reads — a state on its own is an answer with the reason removed.
          </p>

          {reading ? (
            <p className={styles.muted}>Reading the board…</p>
          ) : readError ? (
            <p className={styles.error}>{readError}</p>
          ) : items.length === 0 ? (
            <p className={styles.muted}>Nothing has been filed yet.</p>
          ) : (
            <ul className={styles.feedbackList}>
              {items.map((item) => {
                const href = discussionPath(item.uri, item.author.handle);
                const open = answering === item.uri;

                return (
                  <li key={item.uri} className={styles.feedbackRow}>
                    <div className={styles.feedbackHead}>
                      <span className={styles.feedbackTitle}>
                        {href ? <Link href={href}>{item.title}</Link> : item.title}
                      </span>
                      <span className={styles.feedbackMeta}>
                        {item.upvotes - item.downvotes > 0 ? '+' : ''}
                        {item.upvotes - item.downvotes}
                        {item.status ? ` · ${STATUS_META[item.status.state].label}` : ' · no answer'}
                      </span>
                    </div>

                    <button
                      type="button"
                      className={styles.secondary}
                      onClick={() => {
                        setAnswering(open ? null : item.uri);
                        // Prefilled from what is published, so a note being
                        // edited starts from what it currently says rather than
                        // from nothing — retyping a reason to change one word is
                        // how a reason gets shortened to nothing.
                        setState(item.status?.state ?? 'planned');
                        setNote(item.status?.note ?? '');
                        setStatusError(null);
                      }}
                      aria-expanded={open}
                    >
                      {open ? 'Cancel' : item.status ? 'Change the answer' : 'Answer'}
                    </button>

                    {open && (
                      <div className={styles.feedbackForm}>
                        <label className={styles.field}>
                          <span className={styles.fieldLabel}>State</span>
                          <select
                            className={styles.select}
                            value={state}
                            onChange={(event) => setState(event.target.value as StatusState)}
                            disabled={savingStatus}
                          >
                            {STATUS_STATES.map((option) => (
                              <option key={option} value={option}>
                                {STATUS_META[option].label}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className={styles.field}>
                          <span className={styles.fieldLabel}>Why</span>
                          <textarea
                            rows={3}
                            value={note}
                            placeholder="What you are doing about it, or why not."
                            onChange={(event) => setNote(event.target.value)}
                            disabled={savingStatus}
                          />
                        </label>

                        <button
                          type="button"
                          className={styles.save}
                          disabled={savingStatus}
                          onClick={() => void saveStatus(item)}
                        >
                          {savingStatus ? 'Saving…' : 'Publish the answer'}
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          <div role="alert">
            {statusError && !scopeMissing && <p className={styles.error}>{statusError}</p>}
          </div>
          <div role="status">{statusSaved && <p className={styles.success}>{statusSaved}</p>}</div>
        </section>
      )}
    </>
  );
}
