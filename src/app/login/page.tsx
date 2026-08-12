'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Boxes, ChevronRight, Cloud, Globe, MapPin, Server, Users, X } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { fetchJson, isAbortError } from '@/lib/fetch-json';
import { normalizeHandle, useActorTypeahead } from '@/lib/useActorTypeahead';
import { PDS_HOSTS, type PdsHost } from '@/lib/pds-hosts';
import {
  forgetRecentAccount,
  readRecentAccounts,
  refreshRecentHandles,
  type RecentAccount,
} from '@/lib/recent-accounts';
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
  /**
   * Where to go once this succeeds, from the `next` query param.
   *
   * Read in an effect off `window.location` rather than through
   * `useSearchParams`, which would need a Suspense boundary and would opt this
   * page out of the static prerender it currently gets. Undefined until the
   * effect runs, which is before anybody can have typed a handle.
   *
   * Only a path this app's own prompts put there — see `useSignInHref` — and
   * checked again on the way out of the OAuth flow in `auth-context`, since
   * that is the value that reaches `router.replace()`.
   */
  const [returnTo, setReturnTo] = useState<string | undefined>(undefined);
  useEffect(() => {
    const next = new URLSearchParams(window.location.search).get('next');
    if (next && next.startsWith('/') && !next.startsWith('//')) setReturnTo(next);
  }, []);
  const [view, setView] = useState<View>('signin');
  const [handle, setHandle] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  // Which server the visitor picked, so its row can say so while the redirect
  // is in flight. Null on the sign-in face and whenever nothing is pending.
  const [redirectingTo, setRedirectingTo] = useState<PdsHost | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The accounts that have signed in on this browser. Null until storage has
  // been read, which cannot happen during render: this page is prerendered at
  // build time and localStorage does not exist there, so reading it in a
  // useState initializer would hydrate to different markup than the server
  // sent. Null is therefore "we do not know yet" rather than "none", and the
  // difference matters to the focus effect below.
  const [recent, setRecent] = useState<RecentAccount[] | null>(null);
  // Avatars for those rows, keyed by DID. Held here rather than stored: they
  // are CDN URLs that go stale, and a broken image is worse than a plain
  // coloured circle. Empty until the lookup lands, which the rows survive.
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  // Which remembered account is being signed in to, so its row can say so.
  const [continuingAs, setContinuingAs] = useState<RecentAccount | null>(null);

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
  // pressing Sign in does, not about what to type.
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
      setContinuingAs(null);
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);

  // Read once, on mount, for the reason given where `recent` is declared.
  useEffect(() => {
    setRecent(readRecentAccounts());
  }, []);

  /**
   * Put faces and current handles on the remembered rows.
   *
   * The rows work without this — the stored handle is what they render, and
   * sign-in goes by DID either way — so it is enrichment and never a
   * dependency: any failure leaves the list exactly as it was drawn.
   *
   * The same unauthenticated directory the typeahead uses, for the same reason:
   * there is no session yet to ask anything with. It answers with the account's
   * handle as well as its avatar, which is worth taking — a stored handle is a
   * snapshot from the last sign-in, and handles move.
   *
   * Keyed on the DIDs rather than on `recent`, so writing those fresher handles
   * back does not retrigger the lookup that produced them.
   */
  const recentDids = recent?.map((account) => account.did).join(' ') ?? '';
  useEffect(() => {
    if (!recentDids) return;

    const controller = new AbortController();

    void (async () => {
      try {
        const query = recentDids
          .split(' ')
          .map((did) => `actors=${encodeURIComponent(did)}`)
          .join('&');

        const data = await fetchJson<{
          profiles?: { did?: string; handle?: string; avatar?: string | null }[];
        }>(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfiles?${query}`, {
          signal: controller.signal,
        });

        if (!Array.isArray(data.profiles)) return;

        const faces: Record<string, string> = {};
        const handles = new Map<string, string>();
        for (const profile of data.profiles) {
          if (typeof profile?.did !== 'string') continue;
          if (typeof profile.avatar === 'string') faces[profile.did] = profile.avatar;
          if (typeof profile.handle === 'string') handles.set(profile.did, profile.handle);
        }

        setAvatars(faces);
        setRecent(refreshRecentHandles(handles));
      } catch (err) {
        // Cancelled, offline, or an account this directory has never indexed —
        // which is every account on a PDS Bluesky does not crawl. The rows
        // still say who they are and still sign in.
        if (isAbortError(err)) return;
        console.warn('Could not load remembered accounts:', err);
      }
    })();

    return () => controller.abort();
  }, [recentDids]);

  /**
   * Focus the handle field, but only when it is the way in.
   *
   * This used to be the input's `autoFocus`, which fires at mount — before
   * storage has been read, so it would pop a phone keyboard over the very rows
   * this change added and leave somebody scrolling to find the account they
   * came here to press. Waiting for `recent` to stop being null costs a tick
   * nobody can perceive and gets the question right.
   *
   * Re-runs when the list empties, so forgetting the last account hands focus
   * to the only thing left to type in.
   */
  useEffect(() => {
    if (view !== 'signin' || recent === null || recent.length > 0) return;
    inputRef.current?.focus();
  }, [view, recent]);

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
      await signIn(trimmed, returnTo);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not start that login.',
      );
      setIsLoading(false);
    }
  };

  /**
   * Sign back in as somebody this browser already knows.
   *
   * By DID rather than by the handle on the row, for the reason the settings
   * page's re-authorization gives: the resolver checks `isAtprotoDid` first and
   * skips handle resolution entirely, and the stored handle is a claim from the
   * last sign-in that may have moved since. The DID is the account. It also
   * means the row keeps working for somebody who changed their handle and does
   * not remember what it used to be — which is one of the reasons to keep this
   * list at all.
   *
   * Nothing else is saved: the server still asks whatever it asks. What is
   * skipped is remembering, typing, and mistyping the handle.
   */
  const continueAs = async (account: RecentAccount) => {
    closeSuggestions();
    setIsLoading(true);
    setContinuingAs(account);
    setError(null);

    try {
      await signIn(account.did, returnTo);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : `Could not start a login for @${account.handle}.`,
      );
      setIsLoading(false);
      setContinuingAs(null);
    }
  };

  // Forgetting is immediate and needs no confirmation: it removes a shortcut,
  // not an account, and the way back is to sign in with the handle once.
  const forget = (account: RecentAccount) => {
    setRecent(forgetRecentAccount(account.did));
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
      await signIn(host.host, returnTo);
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
    setContinuingAs(null);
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
              You&rsquo;ll finish signing up on the server you picked, then land
              back here. We never see or store your password.
            </p>

            <p className={styles.footnote}>
              Already running your own server? Sign in with its address instead
              of a handle.
            </p>
          </div>
        ) : (
          <form onSubmit={handleLogin} className={styles.form}>
            {/* Inside the form rather than beside it, which is not only about
                markup: on desktop the card is a two-column grid and .form owns
                the whole right-hand column, so a sibling here would be placed
                by the grid and would land in the greeting's column. Nothing in
                it submits — every button is type="button". */}
            {recent && recent.length > 0 && (
              <div className={styles.accounts}>
                <h2 className={styles.accountsHeading}>Continue as</h2>

                <ul className={styles.accountList}>
                  {recent.map((account) => {
                    const isContinuing = continuingAs?.did === account.did;
                    const avatar = avatars[account.did];

                    return (
                      // Two controls, side by side rather than nested: a button
                      // inside a button is not valid HTML, and forgetting an
                      // account must not be reachable by aiming at the row.
                      <li key={account.did} className={styles.accountRow}>
                        <button
                          type="button"
                          className={styles.accountItem}
                          onClick={() => continueAs(account)}
                          disabled={isLoading}
                        >
                          {avatar ? (
                            // A plain <img> for the same reason the suggestion
                            // list uses one: next/image would need the Bluesky
                            // CDN in next.config.js remotePatterns. alt="" —
                            // the handle is right beside it.
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={avatar}
                              alt=""
                              className={styles.accountAvatar}
                              width={40}
                              height={40}
                            />
                          ) : (
                            <span className={styles.accountAvatarPlaceholder} aria-hidden="true" />
                          )}

                          <span className={styles.accountHandle}>@{account.handle}</span>

                          <span className={styles.accountChevron} aria-hidden="true">
                            {isContinuing ? (
                              <span className={styles.spinner}></span>
                            ) : (
                              <ChevronRight size={18} strokeWidth={2.5} />
                            )}
                          </span>
                        </button>

                        <button
                          type="button"
                          className={styles.forgetButton}
                          onClick={() => forget(account)}
                          disabled={isLoading}
                          aria-label={`Forget @${account.handle}`}
                          title={`Forget @${account.handle}`}
                        >
                          <X size={18} strokeWidth={2.5} aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>

                {/* Mounted whether or not it has anything to say, so the region
                    is already there to announce into when it does. */}
                <p className={styles.accountsStatus} role="status">
                  {continuingAs ? `Signing you in as @${continuingAs.handle}…` : ''}
                </p>

                <p className={styles.accountsNote}>
                  Remembered in this browser, never on our servers. Forget one
                  with ✕.
                </p>

                {/* No rule, per rule 2 — space and one small word separate the
                    shortcut from the long way round. */}
                <p className={styles.divider}>or</p>
              </div>
            )}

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
                  // Focus is handled by an effect rather than by autoFocus; see
                  // the note on it above.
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
                'Sign in'
              )}
            </button>

            <p id={noteId} className={styles.hint}>
              You&rsquo;ll be redirected to your host&rsquo;s account page to
              approve Flushes access. We never see or store your password.
            </p>

            {/* The way in for somebody who has nothing to type in the field
                above. Quiet enough not to compete with Sign in, and a real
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
