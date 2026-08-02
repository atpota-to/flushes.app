'use client';

import React, { forwardRef, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import styles from './ProfileSearch.module.css';
import { fetchJson, isAbortError } from '@/lib/fetch-json';

type UserSuggestion = {
  did: string;
  handle: string;
  displayName?: string;
  avatar?: string | null;
};

type ProfileSearchProps = {
  /**
   * Fired once a navigation has been committed, so a container that expanded
   * to reveal this (the mobile nav bar) can collapse itself again.
   */
  onNavigate?: () => void;
};

/**
 * What /profile/[handle] is actually able to resolve.
 *
 * atproto handles are domain names, so a complete one always contains at least
 * one dot; "dam" is not a handle anyone can own, it is half of one. DIDs are
 * the other identifier the profile route accepts.
 */
const COMPLETE_HANDLE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
const DID = /^did:[a-z]+:\S+$/i;

const normalizeHandle = (value: string) => {
  const trimmed = value.trim();
  return trimmed.startsWith('@') ? trimmed.substring(1) : trimmed;
};

const isResolvable = (value: string) => DID.test(value) || COMPLETE_HANDLE.test(value);

/**
 * The forwarded ref is the text input. The compact nav bar hides this behind a
 * magnifier and needs to put the caret in it the moment it expands, which it
 * cannot do without a handle on the element.
 */
const ProfileSearch = forwardRef<HTMLInputElement, ProfileSearchProps>(function ProfileSearch(
  { onNavigate },
  forwardedRef,
) {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<UserSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  // Which option the combobox considers highlighted. -1 is "none"; the input
  // keeps DOM focus throughout and points at this one with
  // aria-activedescendant, per the WAI-ARIA combobox pattern.
  const [activeIndex, setActiveIndex] = useState(-1);
  const [error, setError] = useState<string | null>(null);
  const suggestionsRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);

  const listboxId = useId();
  const errorId = useId();
  const optionId = (index: number) => `${listboxId}-option-${index}`;

  const closeSuggestions = useCallback(() => {
    setShowSuggestions(false);
    setActiveIndex(-1);
  }, []);

  // Close suggestions when clicking outside.
  //
  // Scoped to the whole form, not just the input: mousedown lands before the
  // submit button's click, so treating the button as "outside" closed the list
  // first and left handleSearch with nothing on screen to prefer.
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        suggestionsRef.current &&
        !suggestionsRef.current.contains(event.target as Node) &&
        !formRef.current?.contains(event.target as Node)
      ) {
        closeSuggestions();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [closeSuggestions]);

  // Enable suggestions with debouncing
  useEffect(() => {
    // Clear previous timer if it exists
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    // Don't search for very short queries
    if (!query || query.length < 2) {
      setSuggestions([]);
      setShowSuggestions(false);
      setActiveIndex(-1);
      return;
    }

    // One controller per keystroke. The debounce alone was not enough: it
    // only stopped requests being *made* less often, and once two were in
    // flight the slower one still won. Typing "da" then "dame" could leave
    // the suggestions for "da" on screen.
    const controller = new AbortController();

    debounceTimerRef.current = setTimeout(async () => {
      try {
        setLoading(true);

        // Format the query - remove @ if it exists
        const searchQuery = normalizeHandle(query);

        const data = await fetchJson<{ actors?: UserSuggestion[] }>(
          `https://public.api.bsky.app/xrpc/app.bsky.actor.searchActorsTypeahead?q=${encodeURIComponent(searchQuery)}&limit=5`,
          { signal: controller.signal },
        );

        if (Array.isArray(data.actors)) {
          setSuggestions(
            data.actors.map((actor) => ({
              did: actor.did,
              handle: actor.handle,
              displayName: actor.displayName,
              avatar: actor.avatar,
            })),
          );
          // A fresh list invalidates whatever index was highlighted against
          // the old one.
          setActiveIndex(-1);
          setShowSuggestions(true);
        }
      } catch (err) {
        // A superseded keystroke is not a failure.
        if (isAbortError(err)) return;
        console.error('Error fetching suggestions:', err);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 300); // 300ms debounce delay

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      // Cancel the request too, not just the timer.
      controller.abort();
    };
  }, [query]);

  const goToProfile = useCallback(
    (handle: string) => {
      // encodeURIComponent so a stray slash in the box cannot address a
      // different route; Next decodes the segment back on the way in.
      router.push(`/profile/${encodeURIComponent(handle)}`);
      closeSuggestions();
      setQuery('');
      setError(null);
      onNavigate?.();
    },
    [router, closeSuggestions, onNavigate],
  );

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const typed = normalizeHandle(query);
    if (!typed) return;

    // Prefer, in order: whatever the arrow keys have highlighted, a suggestion
    // that *is* what was typed (same destination, spelled the way the
    // directory spells it), and otherwise the top hit on screen. All three are
    // handles the directory has already confirmed exist.
    const onScreen = showSuggestions && !loading ? suggestions : [];
    const chosen =
      (activeIndex >= 0 ? onScreen[activeIndex] : undefined) ??
      onScreen.find((s) => s.handle.toLowerCase() === typed.toLowerCase()) ??
      onScreen[0];

    if (chosen) {
      goToProfile(chosen.handle);
      return;
    }

    // With nothing to pick from, a verbatim push is only worth making when the
    // query is something the profile route can resolve.
    if (isResolvable(typed)) {
      goToProfile(typed);
      return;
    }

    // A fragment of a handle is not. Every submission used to push
    // /profile/<whatever was in the box>, so half a handle landed the user on
    // the profile page's raw "Failed to resolve handle: Bad Request" — say it
    // here instead, next to the box that caused it and while it still has
    // focus.
    closeSuggestions();
    setError(`No profile matches "${typed}". Handles are full domains, like alice.bsky.social.`);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (suggestions.length === 0) return;
      event.preventDefault();

      if (!showSuggestions) {
        setShowSuggestions(true);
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

    // Enter is deliberately not handled here: it submits the form, and
    // handleSearch is the single place that decides what a query means —
    // highlighted option first, typed text last.

    if (event.key === 'Escape') {
      if (showSuggestions) {
        event.preventDefault();
        // The nav bar listens for Escape on the document to collapse the
        // mobile search; the first press should only close this list.
        event.stopPropagation();
        closeSuggestions();
      }
      return;
    }

    if (event.key === 'Tab') {
      closeSuggestions();
    }
  };

  return (
    <div className={styles.searchContainer}>
      <form ref={formRef} onSubmit={handleSearch} className={styles.searchForm}>
        <input
          ref={forwardedRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setError(null);
          }}
          placeholder="Search handle"
          className={`${styles.searchInput} font-regular`}
          aria-label="Search for a user profile"
          role="combobox"
          aria-expanded={showSuggestions}
          aria-controls={listboxId}
          aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
          aria-autocomplete="list"
          aria-describedby={error ? errorId : undefined}
          aria-invalid={error ? true : undefined}
          autoComplete="off"
          onKeyDown={handleKeyDown}
        />
        <button type="submit" className={`${styles.searchButton} font-medium`} aria-label="Search">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="8"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          </svg>
        </button>
      </form>

      {error && (
        <p id={errorId} role="alert" className={styles.searchError}>
          {error}
        </p>
      )}

      {/* Suggestions dropdown. Always in the DOM, hidden rather than
          unmounted, so the listbox that aria-controls names is never a
          dangling reference. */}
      <div className={styles.suggestionsContainer} ref={suggestionsRef} hidden={!showSuggestions}>
        {loading && (
          <div className={styles.loadingContainer} role="status">
            <span className={styles.srOnly}>Searching</span>
            <span className={styles.loadingDot} aria-hidden="true"></span>
            <span className={styles.loadingDot} aria-hidden="true"></span>
            <span className={styles.loadingDot} aria-hidden="true"></span>
          </div>
        )}

        <ul
          id={listboxId}
          role="listbox"
          aria-label="Profile suggestions"
          className={styles.suggestionsList}
        >
          {!loading &&
            suggestions.map((suggestion, index) => (
              <li
                key={suggestion.did}
                id={optionId(index)}
                role="option"
                aria-selected={index === activeIndex}
                className={`${styles.suggestionItem} ${index === activeIndex ? styles.suggestionActive : ''}`}
                onClick={() => goToProfile(suggestion.handle)}
              >
                {suggestion.avatar ? (
                  // Stays a plain <img>: next/image would need the Bluesky CDN
                  // added to next.config.js remotePatterns, which is not this
                  // change's to touch. alt="" because the handle sits right
                  // beside it and would otherwise be announced twice.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={suggestion.avatar}
                    alt=""
                    className={styles.avatar}
                    width={28}
                    height={28}
                  />
                ) : (
                  <div className={styles.avatarPlaceholder}></div>
                )}
                <div className={styles.suggestionInfo}>
                  <span className={`${styles.handle} font-medium`}>@{suggestion.handle}</span>
                </div>
              </li>
            ))}
        </ul>

        {!loading && suggestions.length === 0 && (
          <div className={styles.noResults} role="status">No results found</div>
        )}
      </div>
    </div>
  );
});

export default ProfileSearch;
