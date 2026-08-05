'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import Link from 'next/link';
import styles from './admin.module.css';
import { errorMessage, useJsonQuery } from '@/lib/fetch-json';
import { useFundraiserTotal } from '@/lib/useFundraiserTotal';
import {
  DEFAULT_UPDATE_LINES,
  MAX_POST_GRAPHEMES,
  UPDATE_LINKS,
  buildUpdate,
  composeIntentUrl,
  measureUpdate,
  updateLines,
  type UpdateLineId,
  type UpdateStats,
} from '@/lib/flushes-update';

/**
 * A "Flushes update" post, built out of the figures the site already publishes.
 *
 * This is a writing surface, not another publishing form: nothing on this panel
 * writes a record, touches a repo or posts anything. It produces a string, and
 * the two things it can do with that string are put it on the clipboard and
 * hand it to Bluesky's own composer — where a person still has to press post.
 * That is the same arrangement as every other share button in the app, and it
 * is the reason this can sit under the two panels that do write without
 * inheriting any of their care.
 *
 * The panel is arranged around one problem, which is that there are more true
 * things to say than fit in 300 characters. So the ticks choose the sentences,
 * the counter says whether the choice fits, and the box below is the draft —
 * editable, because the last twenty characters of a post are always going to be
 * a judgement call rather than a stat.
 *
 * Both numbers come from routes that are already public and already cached: the
 * aggregates from /api/bluesky/stats, the money from the same shared store the
 * fundraiser bar reads. No new endpoint, and nothing here that a logged-out
 * visitor to /stats could not have worked out for themselves.
 */

/** How long "Copied" stays on the button before it goes back to saying what it does. */
const COPIED_MS = 2000;

export default function UpdatePanel() {
  const linkFieldId = useId();
  const draftFieldId = useId();
  const countId = useId();

  /**
   * The aggregates, through the public route and its five-minute cache — the
   * same response every visitor to /stats gets, and deliberately not asked for
   * fresh. A stat that is four minutes old is not worth making the database
   * recompute every aggregate it has, and the post is going to be written over
   * the next few minutes anyway.
   */
  const {
    data: stats,
    loading,
    error: loadError,
  } = useJsonQuery<UpdateStats>('/api/bluesky/stats');

  /** The same figure the bar and /stats are showing, from the same store. */
  const { total: fundraiser } = useFundraiserTotal();

  const [selected, setSelected] = useState<ReadonlySet<UpdateLineId>>(
    () => new Set(DEFAULT_UPDATE_LINES),
  );
  const [link, setLink] = useState<string>(UPDATE_LINKS[0].href);

  /**
   * The draft, and whether a person has touched it.
   *
   * `draft` is what the buttons act on — always, including after an edit. The
   * flag is what stops a tick box from silently deleting a sentence somebody
   * wrote: while it is false the draft tracks the ticks live, and once it is
   * true the ticks stop writing into the box and the rebuild button lights up
   * instead. Nothing here destroys typed text without being asked to.
   */
  const [draft, setDraft] = useState('');
  const [edited, setEdited] = useState(false);

  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  /**
   * Every sentence the figures support. Memoised on the two payloads rather
   * than rebuilt per render, because the effect below depends on the identity
   * of this array and an array rebuilt every render is an effect that runs
   * every render.
   */
  const lines = useMemo(() => updateLines(stats, fundraiser), [stats, fundraiser]);

  /** What the ticks currently say, before any hand-editing. */
  const generated = useMemo(
    () => buildUpdate(lines, selected, link),
    [lines, selected, link],
  );

  // While the draft is untouched it *is* the generated text, so ticking a box
  // or changing the link updates the box under the cursor immediately. The
  // moment somebody types, this stops.
  useEffect(() => {
    if (!edited) setDraft(generated);
  }, [generated, edited]);

  const measured = measureUpdate(draft);
  const stale = edited && draft !== generated;
  const empty = draft.trim() === '';

  const toggle = (id: UpdateLineId) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const rebuild = () => {
    setDraft(generated);
    setEdited(false);
    setCopied(false);
  };

  const handleCopy = async () => {
    setCopyError(null);
    try {
      // Behind a feature check rather than a try/catch alone: the API is absent
      // on any non-secure origin, and "Copy failed" with no explanation on a
      // page somebody is running over http from a phone is a bad half-hour.
      if (!navigator.clipboard?.writeText) {
        throw new Error('This browser will not let a page write to the clipboard.');
      }
      await navigator.clipboard.writeText(draft);
      setCopied(true);
      window.setTimeout(() => setCopied(false), COPIED_MS);
    } catch (err) {
      setCopyError(errorMessage(err));
    }
  };

  const handleCompose = () => {
    // `noopener` matters more than usual here: the tab being opened is a
    // composer on another origin, and a reference back to this window is not
    // something to hand it.
    window.open(composeIntentUrl(draft), '_blank', 'noopener,noreferrer');
  };

  return (
    <section className={styles.panel}>
      <h2 className={styles.panelTitle}>Flushes update</h2>

      <p className={styles.help}>
        A post about how the network is doing, built from the same figures{' '}
        <Link href="/stats">/stats</Link> shows everybody. Tick what is worth
        saying this week, edit it however you like, and send it to the Bluesky
        composer — nothing here posts anything by itself.
      </p>

      {loading ? (
        <p className={styles.muted}>Reading the stats&hellip;</p>
      ) : loadError ? (
        <p className={styles.error}>
          Could not read the stats: {loadError}. The draft below can still be
          written by hand.
        </p>
      ) : null}

      {/* The ticks. A fieldset because they are one question with ten answers,
          and the legend is what a screen reader reads before the first of
          them — without it each box is announced with only its own label and
          no idea what it is a part of. */}
      <fieldset className={styles.ticks}>
        <legend className={styles.ticksLegend}>What goes in</legend>

        {lines.length === 0 ? (
          <p className={styles.muted}>
            No figures to draw on yet. Write the post by hand below.
          </p>
        ) : (
          <ul className={styles.tickList}>
            {lines.map((line) => (
              <li key={line.id}>
                <label className={styles.tick}>
                  <input
                    type="checkbox"
                    className={styles.tickBox}
                    checked={selected.has(line.id)}
                    onChange={() => toggle(line.id)}
                  />
                  <span className={styles.tickBody}>
                    <span className={styles.tickLabel}>{line.label}</span>
                    {/* The sentence itself, under the label. The whole reason
                        to tick a box is what it will put in the post, so it is
                        shown rather than described. */}
                    <span className={styles.tickText}>{line.text}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <div className={styles.block}>
        <label className={styles.fieldLabel} htmlFor={linkFieldId}>
          Link at the end
        </label>
        <select
          id={linkFieldId}
          className={styles.select}
          value={link}
          onChange={(event) => setLink(event.target.value)}
        >
          {UPDATE_LINKS.map((option) => (
            <option key={option.href} value={option.href}>
              {option.label} — {option.href.replace('https://', '')}
            </option>
          ))}
        </select>
        <p className={styles.muted}>
          Always production, never the testing copy, and always last in the post
          — a draft trimmed by hand should lose a statistic before it loses the
          way in.
        </p>
      </div>

      <div className={styles.block}>
        <div className={styles.draftHead}>
          <label className={styles.fieldLabel} htmlFor={draftFieldId}>
            The post
          </label>
          {/* Live, so the count is announced as it changes rather than only
              when the field is left. `aria-live` on the container and not the
              number, because the number is replaced wholesale on every
              keystroke and a replaced node is not an updated one. */}
          <span
            id={countId}
            className={`${styles.count} ${measured.fits ? '' : styles.countOver}`}
            aria-live="polite"
          >
            {measured.used}/{MAX_POST_GRAPHEMES}
            {measured.overBy > 0 ? ` — ${measured.overBy} over` : ''}
          </span>
        </div>

        <textarea
          id={draftFieldId}
          className={styles.draft}
          value={draft}
          rows={10}
          aria-describedby={countId}
          onChange={(event) => {
            setDraft(event.target.value);
            setEdited(true);
            setCopied(false);
          }}
        />

        {/* Counted in graphemes, which is what Bluesky counts, and said out
            loud once here rather than left as a surprise: 🏳️‍⚧️ is one character
            to the limit and five codepoints to anything counting those. */}
        <p className={styles.muted}>
          Bluesky&rsquo;s limit, counted its way: an emoji is one character, and
          the link counts in full.
        </p>
      </div>

      {/* Only ever shown once the draft and the ticks disagree, which can only
          happen after somebody has typed. Ticking a box while this is up
          changes what "Rebuild" would produce and leaves the draft alone. */}
      {stale && (
        <div className={styles.stale} role="status">
          <p className={styles.staleText}>
            You have edited the draft, so the ticks above have stopped writing
            into it.
          </p>
          <button type="button" className={styles.rebuild} onClick={rebuild}>
            Rebuild from the ticks
          </button>
        </div>
      )}

      <div className={styles.actions}>
        <button
          type="button"
          className={styles.save}
          onClick={handleCompose}
          disabled={empty || !measured.fits}
        >
          Open in Bluesky
        </button>
        <button
          type="button"
          className={styles.secondary}
          onClick={() => void handleCopy()}
          disabled={empty}
        >
          {copied ? 'Copied' : 'Copy text'}
        </button>
      </div>

      <div className={styles.feedback} role="alert">
        {copyError && <p className={styles.error}>{copyError}</p>}
        {!measured.fits && !empty && (
          <p className={styles.error}>
            {measured.overBy} character{measured.overBy === 1 ? '' : 's'} too
            long for a Bluesky post. Untick something, or cut it in the box.
          </p>
        )}
      </div>
    </section>
  );
}
