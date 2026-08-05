'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import styles from './settings.module.css';
import { useAuth } from '@/lib/auth-context';
import { usePreferences, type SyncState } from '@/lib/preferences-context';
import { FLUSH_EMOJIS, FLUSH_EMOJI_LABELS } from '@/lib/flush-emoji';
import { REACTION_EMOJIS, REACTION_EMOJI_LABELS } from '@/lib/reaction-emoji';
import { type Preferences } from '@/lib/preferences';

/**
 * Everything about this app that is a matter of taste.
 *
 * The page is deliberately one column of plain sections rather than tabs or an
 * accordion: there are five things to set and hiding four of them behind
 * chrome to save a scroll would be inventing navigation for a page that fits.
 *
 * Nothing here has a Save button, and that is the design rather than an
 * omission. Every control writes through on change — to React, to
 * `localStorage`, and after a moment to the user's repo — so what is on screen
 * is always what is in force. A Save button on a settings page is a promise
 * that the page can be in a state that is not yet true, and the whole point of
 * this one is that it cannot.
 */

/**
 * What the sync line says, and how loudly.
 *
 * Every one of them opens by saying the settings are saved, because in every
 * one of them they are. What changes is how far they got: this browser, or the
 * account too. A line that led with the failure would read as "your settings
 * were lost", which is the one thing that never happens here.
 */
const SYNC_COPY: Record<SyncState, { tone: 'quiet' | 'good' | 'warn'; text: string }> = {
  local: {
    tone: 'quiet',
    text: 'Saved in this browser. Sign in to get them on your other devices too.',
  },
  syncing: { tone: 'quiet', text: 'Saving…' },
  synced: {
    tone: 'good',
    text: 'Saved to your account. Your other devices pick them up next time they load.',
  },
  upgrade: {
    tone: 'warn',
    text:
      'Saved in this browser. This session was granted its permissions before settings ' +
      'existed, so it cannot write them to your account yet.',
  },
  error: {
    tone: 'warn',
    text:
      'Saved in this browser. Writing them to your account failed. ' +
      'Flushes tries again the next time you change something.',
  },
};

export default function SettingsPage() {
  const { isAuthenticated, reauthorize, signOut, handle } = useAuth();
  const { preferences, update, reset, syncState } = usePreferences();
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [reconnectError, setReconnectError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const sync = SYNC_COPY[isAuthenticated ? syncState : 'local'];

  /**
   * Send them to their own server to approve the wider grant, and come back.
   *
   * `reauthorize` resolves by navigating away, so the busy state it sets is
   * never cleared on the way out; it is cleared only when the call rejects,
   * which is the one path where this page is still on screen afterwards.
   */
  const reconnect = async () => {
    setReconnecting(true);
    setReconnectError(null);
    try {
      await reauthorize('/settings');
    } catch (error) {
      setReconnecting(false);
      setReconnectError(
        error instanceof Error && error.message
          ? error.message
          : 'Could not reach your server. Try again in a moment.',
      );
    }
  };

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <h1 className={styles.title}>Settings</h1>
        <p className={styles.subtitle}>
          Every setting here applies to your copy of Flushes and nothing else.
        </p>
      </header>

      <div className={`${styles.sync} ${styles[sync.tone]}`}>
        <p role="status">{sync.text}</p>

        {/* Only on the one state it fixes. A reconnect button standing beside a
            sync line that says everything is fine is an invitation to re-run an
            authorization for no reason. */}
        {isAuthenticated && syncState === 'upgrade' && (
          <div className={styles.syncAction}>
            <button
              type="button"
              className={styles.reconnect}
              data-sound="tap"
              disabled={reconnecting}
              onClick={() => void reconnect()}
            >
              {reconnecting ? 'Taking you there…' : 'Reconnect your account'}
            </button>
            <p className={styles.syncHint}>
              Opens your server, asks it to approve one more kind of record, and brings
              you back to this page. Your settings are kept either way.
            </p>
          </div>
        )}

        {reconnectError && (
          <p className={styles.syncHint} role="alert">
            {reconnectError}
          </p>
        )}
      </div>

      <Section
        title="Appearance"
        blurb="How the site looks and whether it makes any noise."
      >
        <Choice
          label="Theme"
          hint="Light or dark. Takes effect as you pick it."
          value={preferences.theme}
          options={[
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
          onChange={(value) => update({ theme: value === 'dark' ? 'dark' : 'light' })}
        />
        <Switch
          label="Sound"
          hint="Taps, detents, and the flush itself. Off unless you turn it on; nobody asked a website to make noise."
          checked={preferences.sound}
          onChange={(sound) => update({ sound })}
        />
      </Section>

      <Section
        title="Flush emoji"
        blurb="The palette the composer offers when you post a flush."
      >
        <Switch
          label="Start somewhere different each time"
          hint="On, the picker opens on a random emoji. Off, it always opens on 🚽."
          checked={preferences.randomizeFlushEmoji}
          onChange={(randomizeFlushEmoji) => update({ randomizeFlushEmoji })}
        />
        <EmojiToggleGrid
          legend="Emoji to offer"
          palette={FLUSH_EMOJIS}
          labels={FLUSH_EMOJI_LABELS}
          hidden={preferences.hiddenFlushEmojis}
          onChange={(hiddenFlushEmojis) => update({ hiddenFlushEmojis })}
        />
      </Section>

      <Section
        title="Reaction emoji"
        blurb="What you can react with on somebody else's flush. A separate list from the one above, so pruning your own composer leaves your reactions alone."
      >
        <Switch
          label="Start somewhere different each time"
          hint="Applies to the dial on a phone, and only before you have reacted. Once you have, it opens on your own reaction, so pressing again takes it back."
          checked={preferences.randomizeReactionEmoji}
          onChange={(randomizeReactionEmoji) => update({ randomizeReactionEmoji })}
        />
        <EmojiToggleGrid
          legend="Emoji to offer"
          palette={REACTION_EMOJIS}
          labels={REACTION_EMOJI_LABELS}
          hidden={preferences.hiddenReactionEmojis}
          onChange={(hiddenReactionEmojis) => update({ hiddenReactionEmojis })}
        />
        <p className={styles.footnote}>
          An emoji you switch off still shows on a flush that already has it, and on
          your own reaction. Without those two exceptions the tally would count
          reactions that have no button under them, and one of your own could be left
          with no button to press to take it back.
        </p>
      </Section>

      <Section
        title="Swipe"
        blurb="Dragging a row in the feed sideways reacts to it. Left and right leave different emoji; these are the two."
      >
        <SwipePicker
          label="Swipe left"
          value={preferences.swipeLeftEmoji}
          onChange={(swipeLeftEmoji) => update({ swipeLeftEmoji })}
        />
        <SwipePicker
          label="Swipe right"
          value={preferences.swipeRightEmoji}
          onChange={(swipeRightEmoji) => update({ swipeRightEmoji })}
        />
      </Section>

      {/* Account, and only for somebody who has one — signed out, this section
          would be a heading over a button that says "Sign out" to a person who
          is not in.

          Sign out used to be a button in the nav bar, and it was the only one in
          the app. It moved here when the bar's account corner became a single
          slot: Login when you are out, your own profile when you are in. This is
          the right home for it regardless — it is not a thing anybody does
          often, it is the one account action that pressing again does not undo,
          and three surfaces in the app already send people to it by name to
          re-grant permissions (see ReactionBar, ReplyThread, EngagementDrawer),
          which is a trip that now ends on a page rather than at a button they
          have to spot in a bar. */}
      {isAuthenticated && (
        <Section
          title="Account"
          blurb="The Bluesky account this browser is signed in to."
        >
          <div className={styles.row}>
            <div className={styles.rowText}>
              <span className={styles.rowLabel}>
                {handle ? `Signed in as @${handle}` : 'Signed in'}
              </span>
              <p className={styles.rowHint}>
                Signing out ends this session and forgets it. Your flushes and the
                settings above stay in your repository; sign back in any time to
                pick them up.
              </p>
            </div>
            <button
              type="button"
              className={styles.signOut}
              data-sound="soft"
              disabled={signingOut}
              onClick={() => {
                setSigningOut(true);
                // No catch and no reset of the busy flag: signOut() clears the
                // stored session before it tries to tell the server, so the
                // failure path still leaves this browser signed out and this
                // page re-rendering without the section the button is in.
                void signOut();
              }}
            >
              {signingOut ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        </Section>
      )}

      <section className={styles.section}>
        <div className={styles.resetRow}>
          {confirmingReset ? (
            <>
              <p className={styles.resetWarning}>
                Put every setting on this page back to how it ships?
              </p>
              <div className={styles.resetButtons}>
                <button
                  type="button"
                  className={styles.resetConfirm}
                  data-sound="tap"
                  onClick={() => {
                    reset();
                    setConfirmingReset(false);
                  }}
                >
                  Reset everything
                </button>
                <button
                  type="button"
                  className={styles.resetCancel}
                  data-sound="soft"
                  onClick={() => setConfirmingReset(false)}
                >
                  Keep my settings
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              className={styles.resetTrigger}
              data-sound="soft"
              onClick={() => setConfirmingReset(true)}
            >
              Reset to defaults
            </button>
          )}
        </div>
      </section>

      {/* Shown to everybody, not only the signed-out. The fact it carries is
          about the record, and the people who have one are the signed-in. */}
      <p className={styles.footnote}>
        {!isAuthenticated && (
          <>
            <Link href="/login" className={styles.link}>
              Sign in
            </Link>{' '}
            and these go into your own repository, as an{' '}
          </>
        )}
        {isAuthenticated && 'These live in your own repository, as an '}
        <code className={styles.code}>im.flushing.preferences</code> record. Anyone
        can read it, the way anyone can read your flushes, so it holds what is on
        this page and nothing more.
      </p>
    </div>
  );
}

/* ==========================================================================
   The pieces

   Small enough to live beside the page rather than in components/: none of
   them is used anywhere else, and each is a label, a hint and one input.
   ========================================================================== */

function Section({
  title,
  blurb,
  children,
}: {
  title: string;
  blurb: string;
  children: React.ReactNode;
}) {
  const headingId = useId();
  return (
    <section className={styles.section} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.sectionTitle}>
        {title}
      </h2>
      <p className={styles.sectionBlurb}>{blurb}</p>
      <div className={styles.controls}>{children}</div>
    </section>
  );
}

/**
 * A labelled on/off.
 *
 * A real checkbox under a styled box rather than a `role="switch"` div: it
 * arrives with the keyboard behaviour, the label association and the
 * form-control semantics already correct, and the visual is entirely CSS on
 * `:checked`.
 */
function Switch({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className={styles.row}>
      <div className={styles.rowText}>
        <label htmlFor={id} className={styles.rowLabel}>
          {label}
        </label>
        <p id={hintId} className={styles.rowHint}>
          {hint}
        </p>
      </div>
      <input
        id={id}
        type="checkbox"
        className={styles.switch}
        checked={checked}
        aria-describedby={hintId}
        onChange={(event) => onChange(event.target.checked)}
      />
    </div>
  );
}

/** A short list of mutually exclusive options, as a radio group. */
function Choice({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (next: string) => void;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className={styles.row}>
      <div className={styles.rowText}>
        <span className={styles.rowLabel} id={id}>
          {label}
        </span>
        <p id={hintId} className={styles.rowHint}>
          {hint}
        </p>
      </div>
      <div
        className={styles.segmented}
        role="radiogroup"
        aria-labelledby={id}
        aria-describedby={hintId}
      >
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={option.value === value}
            className={`${styles.segment} ${option.value === value ? styles.segmentOn : ''}`}
            data-sound="tap"
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * The palette, as a grid of checkboxes.
 *
 * Checked means offered, which is the inverse of what gets stored — the record
 * holds what to hide, for the reasons on `Preferences`. Doing the flip here
 * rather than in the record is what keeps the control readable: "tick the ones
 * you want" is the only sensible way round for a person, and "store the ones
 * they objected to" is the only sensible way round for a record that has to
 * survive the palette growing.
 *
 * The last one cannot be switched off. A picker with nothing in it is not a
 * preference anybody means to express, and the alternative to refusing is a
 * composer that cannot post.
 */
function EmojiToggleGrid({
  legend,
  palette,
  labels,
  hidden,
  onChange,
}: {
  legend: string;
  palette: readonly string[];
  labels: Readonly<Record<string, string>>;
  hidden: readonly string[];
  onChange: (next: string[]) => void;
}) {
  const hiddenSet = new Set(hidden);
  const shownCount = palette.length - palette.filter((emoji) => hiddenSet.has(emoji)).length;
  const isLastOne = shownCount <= 1;

  const toggle = (emoji: string) => {
    const next = new Set(hiddenSet);
    if (next.has(emoji)) next.delete(emoji);
    else if (!isLastOne) next.add(emoji);
    onChange([...next]);
  };

  return (
    <fieldset className={styles.grid}>
      <legend className={styles.gridLegend}>
        {legend}
        <span className={styles.gridCount}>
          {shownCount} of {palette.length} on
        </span>
      </legend>

      <div className={styles.gridButtons}>
        {palette.map((emoji) => {
          const on = !hiddenSet.has(emoji);
          return (
            <label
              key={emoji}
              className={`${styles.chip} ${on ? styles.chipOn : ''}`}
              title={labels[emoji] ?? emoji}
            >
              <input
                type="checkbox"
                className={styles.chipInput}
                checked={on}
                // The last one standing refuses to be switched off, and says so
                // rather than silently ignoring the click.
                disabled={on && isLastOne}
                onChange={() => toggle(emoji)}
              />
              <span className={styles.chipGlyph} aria-hidden="true">
                {emoji}
              </span>
              <span className={styles.visuallyHidden}>{labels[emoji] ?? emoji}</span>
            </label>
          );
        })}
      </div>

      <div className={styles.gridActions}>
        <button
          type="button"
          className={styles.gridAction}
          data-sound="soft"
          onClick={() => onChange([])}
          disabled={hidden.length === 0}
        >
          Turn all on
        </button>
      </div>
    </fieldset>
  );
}

/** One reaction emoji, chosen from the whole reaction set. */
function SwipePicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (next: Preferences['swipeLeftEmoji']) => void;
}) {
  const id = useId();
  return (
    <div className={styles.row}>
      <div className={styles.rowText}>
        <label htmlFor={id} className={styles.rowLabel}>
          {label}
        </label>
        <p className={styles.rowHint}>
          Currently <span aria-hidden="true">{value}</span>{' '}
          {REACTION_EMOJI_LABELS[value as keyof typeof REACTION_EMOJI_LABELS] ?? value}.
        </p>
      </div>
      {/* A native select rather than another grid: this is one choice out of
          fifty-five, it is not something anybody browses, and a select is the
          control every platform already has a good picker for — a wheel on
          iOS, a searchable list on a desktop. */}
      <select
        id={id}
        className={styles.select}
        value={value}
        onChange={(event) =>
          onChange(event.target.value as Preferences['swipeLeftEmoji'])
        }
      >
        {REACTION_EMOJIS.map((emoji) => (
          <option key={emoji} value={emoji}>
            {emoji}  {REACTION_EMOJI_LABELS[emoji]}
          </option>
        ))}
      </select>
    </div>
  );
}
