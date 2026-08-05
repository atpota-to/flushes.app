'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import styles from './ActorPicker.module.css';
import { normalizeHandle, useActorTypeahead, type ActorSuggestion } from '@/lib/useActorTypeahead';

/**
 * Pick an account, out of Bluesky's public directory.
 *
 * A sibling of `ProfileSearch` rather than a refactor of it, and the difference
 * is the contract rather than the markup: that one *navigates* — it will push
 * `/profile/<whatever was typed>` when the string looks resolvable, because a
 * profile page can resolve a handle for itself and a wrong guess costs a 404.
 * This one *returns a selection*, and what the caller does with it is write a
 * record naming that account in public. So a typed handle is never good enough
 * here: the record is keyed by DID, only a directory hit carries one, and the
 * failure this refuses is "recorded a stranger because two handles differ by a
 * character".
 *
 * Which is also why the two are not one component with a mode flag. The shared
 * half — debounce, cancellation, whether the list is showing — is already
 * shared, in `useActorTypeahead`. What is left is the part that differs.
 *
 * The keyboard behaviour follows the WAI-ARIA combobox pattern: the input keeps
 * DOM focus throughout and points at the highlighted option with
 * `aria-activedescendant`, so the options are list items rather than buttons.
 */

interface ActorPickerProps {
  /** Fired with the chosen account. The picker clears itself afterwards. */
  onSelect: (actor: ActorSuggestion) => void;
  /** The field's own label, rendered above it. */
  label: string;
  placeholder?: string;
  disabled?: boolean;
}

export default function ActorPicker({
  onSelect,
  label,
  placeholder = 'Search a handle',
  disabled = false,
}: ActorPickerProps) {
  const [query, setQuery] = useState('');
  const { suggestions, loading, open, dismiss, reopen } = useActorTypeahead(query);
  /** Which option the arrow keys are on. -1 is none. */
  const [activeIndex, setActiveIndex] = useState(-1);
  const [note, setNote] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);

  const inputId = useId();
  const listboxId = useId();
  const noteId = useId();
  const optionId = (index: number) => `${listboxId}-option-${index}`;

  // A fresh list invalidates whatever index was highlighted against the old one.
  useEffect(() => {
    setActiveIndex(-1);
  }, [suggestions]);

  const close = useCallback(() => {
    dismiss();
    setActiveIndex(-1);
  }, [dismiss]);

  // Close the list on a click anywhere else. mousedown rather than click, so it
  // lands before a button underneath takes its own action.
  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) close();
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [close]);

  const choose = useCallback(
    (actor: ActorSuggestion) => {
      onSelect(actor);
      setQuery('');
      setNote(null);
      close();
    },
    [onSelect, close],
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (suggestions.length === 0) return;
      event.preventDefault();

      if (!open) {
        reopen();
        setActiveIndex(event.key === 'ArrowDown' ? 0 : suggestions.length - 1);
        return;
      }

      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((current) => {
        const next = current + step;
        if (next < 0) return suggestions.length - 1;
        if (next >= suggestions.length) return 0;
        return next;
      });
      return;
    }

    if (event.key === 'Enter') {
      // There is no form around this field, deliberately — Enter here means
      // "take the highlighted account", and inside a form it would also submit
      // whatever the enclosing panel's button does.
      event.preventDefault();

      const typed = normalizeHandle(query);
      if (!typed) return;

      const onScreen = open && !loading ? suggestions : [];
      const chosen =
        (activeIndex >= 0 ? onScreen[activeIndex] : undefined) ??
        onScreen.find((s) => s.handle.toLowerCase() === typed.toLowerCase());

      if (chosen) {
        choose(chosen);
        return;
      }

      // Deliberately no "use what was typed" fallback; see the note at the top.
      // The first hit is not taken either: Enter on a list nobody has arrowed
      // into would then record whoever the directory ranked first.
      setNote('Pick an account from the list — a donor is recorded against its DID.');
      return;
    }

    if (event.key === 'Escape') {
      if (open) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
      return;
    }

    if (event.key === 'Tab') close();
  };

  return (
    <div className={styles.picker} ref={containerRef}>
      <label className={styles.label} htmlFor={inputId}>
        {label}
      </label>

      <div className={styles.field}>
        <input
          id={inputId}
          type="text"
          className={styles.input}
          value={query}
          disabled={disabled}
          placeholder={placeholder}
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
          aria-autocomplete="list"
          aria-describedby={note ? noteId : undefined}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(event) => {
            setQuery(event.target.value);
            setNote(null);
            // Typing is the signal that the list is wanted again; see the note
            // on `dismissed` in useActorTypeahead.
            reopen();
          }}
          onKeyDown={handleKeyDown}
        />
      </div>

      {note && (
        <p id={noteId} role="alert" className={styles.note}>
          {note}
        </p>
      )}

      {/* Always in the DOM, hidden rather than unmounted, so the listbox that
          aria-controls names is never a dangling reference. */}
      <div className={styles.panel} hidden={!open}>
        {loading && (
          <div className={styles.loading} role="status">
            <span className={styles.visuallyHidden}>Searching</span>
            <span className={styles.dot} aria-hidden="true" />
            <span className={styles.dot} aria-hidden="true" />
            <span className={styles.dot} aria-hidden="true" />
          </div>
        )}

        <ul id={listboxId} role="listbox" aria-label="Matching accounts" className={styles.list}>
          {!loading &&
            suggestions.map((suggestion, index) => (
              <li
                key={suggestion.did}
                id={optionId(index)}
                role="option"
                aria-selected={index === activeIndex}
                className={`${styles.option} ${index === activeIndex ? styles.optionActive : ''}`}
                onClick={() => choose(suggestion)}
              >
                {suggestion.avatar ? (
                  // Stays a plain <img>, like ProfileSearch's: next/image would
                  // need the Bluesky CDN in next.config.js remotePatterns.
                  // alt="" because the handle is right beside it.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={suggestion.avatar}
                    alt=""
                    className={styles.avatar}
                    width={36}
                    height={36}
                  />
                ) : (
                  <span className={styles.avatarPlaceholder} aria-hidden="true" />
                )}
                <span className={styles.optionText}>
                  {suggestion.displayName && (
                    <span className={styles.displayName}>{suggestion.displayName}</span>
                  )}
                  <span className={styles.handle}>@{suggestion.handle}</span>
                </span>
              </li>
            ))}
        </ul>

        {!loading && suggestions.length === 0 && (
          <p className={styles.empty} role="status">
            No account matches that.
          </p>
        )}
      </div>
    </div>
  );
}
