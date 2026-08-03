'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { normalizeHandle, useActorTypeahead } from '@/lib/useActorTypeahead';
import styles from './login.module.css';

export default function LoginPage() {
  const router = useRouter();
  const { signIn } = useAuth();
  const [handle, setHandle] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Nobody remembers whether they are alice.bsky.social or alice.com, and a
  // typo here costs a full round trip to a PDS that does not exist. The same
  // directory the profile search uses answers it while they type.
  const { suggestions, loading, open, dismiss, reopen } = useActorTypeahead(handle);
  // Highlighted option, per the WAI-ARIA combobox pattern: the input keeps DOM
  // focus and names this one with aria-activedescendant. -1 is "none".
  const [activeIndex, setActiveIndex] = useState(-1);

  const inputRef = useRef<HTMLInputElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);

  const listboxId = useId();
  // Describes the submit button rather than the field: it is about what
  // pressing Sign In does, not about what to type.
  const noteId = useId();
  const optionId = (index: number) => `${listboxId}-option-${index}`;

  // Suggestions are showing only when there is something to show them for.
  const showSuggestions = open && !isLoading;

  // A fresh list invalidates whatever index was highlighted against the old one.
  useEffect(() => {
    setActiveIndex(-1);
  }, [suggestions]);

  const closeSuggestions = useCallback(() => {
    dismiss();
    setActiveIndex(-1);
  }, [dismiss]);

  // Reaching for anything else on the card puts the list away. Scoped to the
  // field rather than the input alone so a mousedown on an option — which
  // lands before its own click — is not treated as "outside".
  useEffect(() => {
    if (!showSuggestions) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (fieldRef.current && !fieldRef.current.contains(event.target as Node)) {
        closeSuggestions();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [showSuggestions, closeSuggestions]);

  // Picking a suggestion fills the field rather than signing in on the spot: a
  // mistap would otherwise bounce the user out to somebody else's server.
  const choose = (chosen: string) => {
    setHandle(chosen);
    closeSuggestions();
    setError(null);
    inputRef.current?.focus();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (suggestions.length === 0) return;
      event.preventDefault();

      if (!showSuggestions) {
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

    // Enter takes the highlighted option if there is one — and only fills the
    // field with it, so the same key never both picks an account and leaves
    // the site. With nothing highlighted it falls through and submits.
    if (event.key === 'Enter' && showSuggestions && activeIndex >= 0) {
      event.preventDefault();
      choose(suggestions[activeIndex].handle);
      return;
    }

    if (event.key === 'Escape' && showSuggestions) {
      event.preventDefault();
      closeSuggestions();
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();

    // The @ is habit, not part of the identifier — the resolver would choke
    // on it and blame the handle.
    const trimmed = normalizeHandle(handle);
    if (!trimmed) {
      setError('Enter your handle or DID.');
      return;
    }

    closeSuggestions();
    setIsLoading(true);
    setError(null);

    try {
      // Redirects out to the user's PDS, so nothing after this runs on success.
      await signIn(trimmed);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not start that login.',
      );
      setIsLoading(false);
    }
  };

  return (
    <div className={styles.container}>
      <div className={styles.loginBox}>
        <h1 className={styles.title}>Atmosphere Login</h1>
        <p className={styles.subtitle}>
          Sign in with your Bluesky account, or any other AT Protocol account
        </p>

        <form onSubmit={handleLogin} className={styles.form}>
          <div className={styles.inputGroup}>
            <label htmlFor="handle" className={styles.label}>
              Username
            </label>

            <div className={styles.comboField} ref={fieldRef}>
              <input
                id="handle"
                ref={inputRef}
                type="text"
                value={handle}
                onChange={(e) => {
                  setHandle(e.target.value);
                  setError(null);
                  // Typing is the signal that the list is wanted again. Keyed
                  // to the edit, not to the value — choosing a suggestion also
                  // changes the value, and must not reopen what it just closed.
                  reopen();
                }}
                onKeyDown={handleKeyDown}
                placeholder="alice.bsky.social"
                className={styles.input}
                disabled={isLoading}
                role="combobox"
                aria-expanded={showSuggestions}
                aria-controls={listboxId}
                aria-activedescendant={
                  showSuggestions && activeIndex >= 0 ? optionId(activeIndex) : undefined
                }
                aria-autocomplete="list"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
              />

              {/* Always mounted, hidden rather than unmounted, so the listbox
                  aria-controls names is never a dangling reference. */}
              <div className={styles.suggestions} hidden={!showSuggestions}>
                {loading && (
                  <div className={styles.loadingRow} role="status">
                    <span className={styles.srOnly}>Searching</span>
                    <span className={styles.loadingDot} aria-hidden="true"></span>
                    <span className={styles.loadingDot} aria-hidden="true"></span>
                    <span className={styles.loadingDot} aria-hidden="true"></span>
                  </div>
                )}

                <ul
                  id={listboxId}
                  role="listbox"
                  aria-label="Matching accounts"
                  className={styles.suggestionsList}
                >
                  {!loading &&
                    suggestions.map((suggestion, index) => (
                      <li
                        key={suggestion.did}
                        id={optionId(index)}
                        role="option"
                        aria-selected={index === activeIndex}
                        className={`${styles.suggestion} ${
                          index === activeIndex ? styles.suggestionActive : ''
                        }`}
                        onClick={() => choose(suggestion.handle)}
                      >
                        {suggestion.avatar ? (
                          // A plain <img>: next/image would need the Bluesky
                          // CDN in next.config.js remotePatterns. alt="" —
                          // the handle sits right beside it.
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
                        <span className={styles.suggestionHandle}>@{suggestion.handle}</span>
                      </li>
                    ))}
                </ul>

                {!loading && suggestions.length === 0 && (
                  <div className={styles.noResults} role="status">
                    No accounts match that yet. You can still type it in full.
                  </div>
                )}
              </div>
            </div>
          </div>

          {error && (
            <div className={styles.error} role="alert">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={isLoading || !handle.trim()}
            className={styles.submitButton}
            aria-describedby={noteId}
          >
            {isLoading ? (
              <>
                <span className={styles.spinner}></span>
                Connecting...
              </>
            ) : (
              'Sign In'
            )}
          </button>

          <p id={noteId} className={styles.hint}>
            Signing in sends you to whoever hosts your account, and you approve
            Flushes there. Your password is typed on their page, never on this
            one, and Flushes is handed a token instead of it.
          </p>
        </form>

        <div className={styles.footer}>
          <button onClick={() => router.push('/')} className={styles.backButton}>
            ← Back to the feed
          </button>
        </div>
      </div>
    </div>
  );
}
