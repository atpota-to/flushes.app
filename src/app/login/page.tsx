'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Boxes, ChevronRight, Cloud, Globe, MapPin, Server, Users } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { normalizeHandle, useActorTypeahead } from '@/lib/useActorTypeahead';
import { PDS_HOSTS, type PdsHost } from '@/lib/pds-hosts';
import styles from './login.module.css';

/** Names in the host list, resolved to components here so the data stays data. */
const HOST_ICONS = {
  cloud: Cloud,
  users: Users,
  globe: Globe,
  server: Server,
  boxes: Boxes,
} as const;

/**
 * One card, two faces. Signing in and getting an account are the same OAuth
 * redirect with a different identifier — a handle in one, a server's base URL
 * in the other — so they are one page and not two routes.
 *
 * Sign-in stays the face you land on, and its field keeps autofocus: almost
 * everybody arriving here already has an account, and making them click past a
 * chooser first would tax the common path to advertise the rare one.
 */
type View = 'signin' | 'create';

export default function LoginPage() {
  const router = useRouter();
  const { signIn } = useAuth();
  const [view, setView] = useState<View>('signin');
  const [handle, setHandle] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  // Which server the visitor picked, so its row can say so while the redirect
  // is in flight. Null on the sign-in face and whenever nothing is pending.
  const [redirectingTo, setRedirectingTo] = useState<PdsHost | null>(null);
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

  // Both faces leave with a full navigation to somebody else's server. Come
  // straight back with the browser's back button and the page is often restored
  // from the back/forward cache with this state frozen exactly as it was: every
  // control disabled, one row still saying it is redirecting, and no way to try
  // again short of a reload. An effect on mount does not fire on a bfcache
  // restore; pageshow does, which is the whole reason it exists.
  useEffect(() => {
    const restore = () => {
      setIsLoading(false);
      setRedirectingTo(null);
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);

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

  // The same call as signing in, given a server instead of a person. The
  // server's own page takes it from there — choose a handle, agree to their
  // terms, pass whatever checks they run — and sends the finished account back
  // to /auth/callback.
  const chooseHost = async (host: PdsHost) => {
    setIsLoading(true);
    setRedirectingTo(host);
    setError(null);

    try {
      await signIn(host.host);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : `Could not reach ${host.domain}. Try another server.`,
      );
      setIsLoading(false);
      setRedirectingTo(null);
    }
  };

  // Crossing to the other face cancels whatever this one had pending, and
  // drops its error with it — a handle that would not resolve means nothing on
  // the chooser, and a server that would not answer means nothing in the field.
  //
  // Clearing isLoading is the important half. Starting OAuth is a fetch to
  // somebody else's server with no timeout on it, so an unreachable host does
  // not fail, it hangs — and every control that begins a redirect is disabled
  // while it does. Without a live way off this face that is a card with nothing
  // left on it to press. Which is why the two controls that call this are the
  // ones never disabled: "Get one" on the sign-in face, "Back to sign in" on
  // the chooser. The third way out leaves for the feed and resets everything by
  // unmounting.
  //
  // The abandoned request is still out there and will still navigate if it ever
  // comes back. That is the library's to own; not stranding anyone in the
  // meantime is ours.
  const crossTo = (next: View) => {
    closeSuggestions();
    setError(null);
    setIsLoading(false);
    setRedirectingTo(null);
    setView(next);
  };

  const creating = view === 'create';

  return (
    <div className={styles.container}>
      <div className={styles.loginBox}>
        <h1 className={styles.title}>
          {creating ? 'Get an account' : 'Atmosphere Login'}
        </h1>
        <p className={styles.subtitle}>
          {creating
            ? 'Pick somewhere to keep it'
            : 'Sign in with your Bluesky account, or any other AT Protocol account'}
        </p>

        {creating ? (
          <div className={styles.chooser}>
            <p className={styles.chooserIntro}>
              Not a Flushes account — an Atmosphere one. The same account signs
              you in to Bluesky and everywhere else on the network, and your
              handle and posts live on the server you pick. You can move them
              somewhere else later.
            </p>

            <ul className={styles.hostList}>
              {PDS_HOSTS.map((host) => {
                const Icon = HOST_ICONS[host.icon];
                const isRedirecting = redirectingTo?.id === host.id;

                return (
                  <li key={host.id}>
                    <button
                      type="button"
                      className={styles.hostItem}
                      onClick={() => chooseHost(host)}
                      disabled={isLoading}
                    >
                      <span className={styles.hostIcon} aria-hidden="true">
                        <Icon size={20} strokeWidth={2.5} />
                      </span>

                      <span className={styles.hostInfo}>
                        <span className={styles.hostName}>
                          {host.name}
                          {host.recommended && (
                            <span className={styles.hostBadge}>recommended</span>
                          )}
                        </span>
                        <span className={styles.hostDomain}>{host.domain}</span>
                        <span className={styles.hostRegion}>
                          <MapPin size={12} strokeWidth={2.5} aria-hidden="true" />
                          {host.region}
                        </span>
                      </span>

                      <span className={styles.hostChevron} aria-hidden="true">
                        {isRedirecting ? (
                          <span className={styles.spinner}></span>
                        ) : (
                          <ChevronRight size={20} strokeWidth={2.5} />
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {/* Mounted whether or not it has anything to say, so the region is
                already there to announce into when it does. */}
            <p className={styles.chooserStatus} role="status">
              {redirectingTo ? `Taking you to ${redirectingTo.domain}…` : ''}
            </p>

            {error && (
              <div className={styles.error} role="alert">
                {error}
              </div>
            )}

            <p className={styles.hint}>
              You finish signing up on the server you picked, then land back
              here. Your password is typed on their page, never on this one.
            </p>

            <p className={styles.footnote}>
              Already running your own server? Sign in with its address instead
              of a handle.
            </p>
          </div>
        ) : (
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

            {/* The way in for somebody who has nothing to type in the field
                above. Quiet enough not to compete with Sign In, and a real
                44px target rather than a line of small print. */}
            <div className={styles.altAction}>
              <span className={styles.altPrompt}>No account yet?</span>
              <button
                type="button"
                onClick={() => crossTo('create')}
                className={styles.altButton}
              >
                Get one
              </button>
            </div>
          </form>
        )}

        <div className={styles.footer}>
          <button
            onClick={creating ? () => crossTo('signin') : () => router.push('/')}
            className={styles.backButton}
          >
            {creating ? '← Back to sign in' : '← Back to the feed'}
          </button>
        </div>
      </div>
    </div>
  );
}
