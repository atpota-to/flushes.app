'use client';

import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { OAuthSession } from '@atproto/oauth-client-browser';
import { isAbortError } from './fetch-json';
import { rememberRecentAccount } from './recent-accounts';

interface AuthContextType {
  session: OAuthSession | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  /**
   * Start a sign-in. `returnTo` is a same-origin path to land on afterwards;
   * omitted, the callback goes to the feed.
   */
  signIn: (handle: string, returnTo?: string) => Promise<void>;
  /**
   * Ask the user's own server to widen this session's grant, and come back.
   *
   * Not a sign-out followed by a sign-in, which is what the settings page used
   * to have to tell people to do by hand. It is one authorization request for
   * the account already signed in, named by DID, carrying the scope this build
   * asks for. Two things follow from starting it without revoking anything
   * first: somebody who changes their mind at their server's consent screen
   * still has the session they arrived with, and the new grant simply replaces
   * the old one under the same `sub` when they do not.
   *
   * Resolves by navigating away, so nothing after the await runs on success.
   * Rejects if there is no session to widen.
   */
  reauthorize: (returnTo: string) => Promise<void>;
  signOut: () => Promise<void>;
  restoreSession: (did: string) => Promise<OAuthSession>;
  /**
   * Where to go once a sign-in completes, if the flow that started it asked to
   * come back somewhere in particular. Null for an ordinary sign-in, which
   * lands on the feed.
   */
  postSignInPath: string | null;
  // Legacy compatibility properties for existing code
  accessToken: string | null;
  refreshToken: string | null;
  did: string | null;
  /**
   * The signed-in account's handle, or null until it has resolved (and for a
   * DID whose handle cannot be verified at all).
   *
   * This used to be a hardcoded null with a note reading "will be fetched by
   * components when needed", and the nav bar was the only component that did.
   * It is not only a label any more: the feed stamps it onto a flush the
   * moment it is written, so the row it puts on screen carries the same
   * identity the indexed copy will arrive with rather than reading "You" until
   * the index catches up. Resolving it once here is what lets both surfaces
   * agree without either of them asking twice.
   */
  handle: string | null;
  pdsEndpoint: string | null;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [session, setSession] = useState<OAuthSession | null>(null);
  const [handle, setHandle] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isClient, setIsClient] = useState(false);
  const [postSignInPath, setPostSignInPath] = useState<string | null>(null);

  // Track if we're on the client side
  useEffect(() => {
    setIsClient(true);
  }, []);

  // Initialize the OAuth client on mount (client-side only), and subscribe to
  // session lifecycle events. Both live in one effect so the listener is
  // attached before init() can resolve and is torn down with the component.
  useEffect(() => {
    if (!isClient) return;

    let cancelled = false;
    let detach: (() => void) | undefined;

    async function initialize() {
      try {
        setIsLoading(true);

        // Dynamic import to ensure client-side only execution
        const { initializeOAuthClient, getOauthEvents } = await import('./oauth/client');

        const events = getOauthEvents();
        const onDeleted = (event: Event) => {
          const sub = (event as CustomEvent<{ sub?: string }>).detail?.sub;
          setSession((current) =>
            current && current.sub === sub ? null : current,
          );
        };
        events.addEventListener('deleted', onDeleted);
        detach = () => events.removeEventListener('deleted', onDeleted);

        const result = await initializeOAuthClient();
        if (cancelled) return;
        if (result) {
          setSession(result.session);
          // Only ever a path this app put there itself before redirecting, and
          // it comes back out of the client's own local state store rather than
          // off the returning URL. Validated all the same: this value ends up in
          // router.replace(), and the one shape that must never reach it is
          // something that navigates off-origin. `//evil.example` is a
          // protocol-relative URL that a naive "starts with /" test would pass.
          const returnTo = result.state;
          setPostSignInPath(
            typeof returnTo === 'string' &&
              returnTo.startsWith('/') &&
              !returnTo.startsWith('//')
              ? returnTo
              : null,
          );
        }
      } catch (error) {
        console.error('Failed to initialize OAuth client:', error);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    initialize();

    return () => {
      cancelled = true;
      detach?.();
    };
  }, [isClient]);

  /**
   * Resolve the signed-in DID to a handle.
   *
   * /api/bluesky/profile does the resolution server-side and verifies the
   * handle points back at this DID before returning it. Reading the DID
   * document straight from the browser was the previous first attempt, but it
   * took `alsoKnownAs[0]` at face value — that field is written by whoever
   * controls the DID, so it is a claim rather than proof. One round trip to
   * our own origin is also more reliable than a cross-origin read of
   * plc.directory, which is subject to CORS and doesn't cover did:web at all.
   *
   * Keyed on the DID rather than on the session object, which is replaced
   * whenever a token is refreshed: the handle behind a given DID does not
   * change often enough to be worth re-asking every time that happens. Signing
   * out drops the DID, which clears the handle on the way through.
   *
   * It is also where the login page's shortcut list is written, because this is
   * the only moment the app holds both halves of what that list needs: a DID
   * that has actually completed sign-in, and a handle that has been verified to
   * point back at it. Doing it at the point of resolution rather than at the
   * point of sign-in also covers the session that was already there when the
   * tab opened, which is the ordinary case — most sessions end by expiring, not
   * by anyone pressing anything.
   */
  const did = session?.sub;
  useEffect(() => {
    // Cleared rather than left standing, so a second account signing in never
    // renders under the first one's name while its own lookup is in flight.
    setHandle(null);
    if (!did) return;

    const controller = new AbortController();

    void (async () => {
      try {
        const response = await fetch('/api/bluesky/profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ did }),
          signal: controller.signal,
        });
        if (!response.ok) return;

        const data = await response.json();
        if (typeof data.handle === 'string' && data.handle) {
          setHandle(data.handle);
          // Kept across sign-out on purpose: the whole point is to still be
          // there when the session is not. Nothing is stored but the DID and
          // this handle, and /login can forget any of them — see
          // `recent-accounts`.
          rememberRecentAccount(did, data.handle);
        }
      } catch (error) {
        if (isAbortError(error)) return;
        console.warn('Failed to resolve handle:', error);
      }
    })();

    return () => controller.abort();
  }, [did]);

  // `identifier` rather than `handle`: the state above owns that name now, and
  // what is passed here can also be a DID or a PDS URL.
  const handleSignIn = async (identifier: string, returnTo?: string) => {
    if (!isClient) {
      throw new Error('Sign in can only be called on the client side');
    }

    const { signIn } = await import('./oauth/client');
    // Passed through as the OAuth request's app state, and read back out at
    // the top of this file — where it is also validated, because it ends up in
    // router.replace(). The sign-in page takes it off its own `next` query
    // param, which the prompts in the engagement layer put there.
    await signIn(identifier, returnTo ? { returnTo } : undefined);
    // signIn resolves by navigating away, so nothing after this runs.
  };

  /**
   * Re-run authorization for the account already signed in.
   *
   * By DID rather than by `handle`: the resolver checks `isAtprotoDid` first
   * and skips handle resolution entirely, and the handle here is a claim
   * resolved a round trip after sign-in that can be null or stale. The DID is
   * the account.
   *
   * Nothing is revoked first. A session that is never replaced is better than
   * no session at all, which is what a sign-out would leave anybody who
   * abandoned the consent screen.
   */
  const handleReauthorize = async (returnTo: string) => {
    if (!isClient) {
      throw new Error('Reauthorize can only be called on the client side');
    }
    if (!did) {
      throw new Error('There is no session to reauthorize');
    }

    const { signIn } = await import('./oauth/client');
    await signIn(did, { returnTo });
    // Resolves by navigating away, so nothing after this runs.
  };

  const handleSignOut = async () => {
    if (!isClient) {
      throw new Error('Sign out can only be called on the client side');
    }

    // Drop local state first so the UI updates even if the network revoke
    // fails; the stored session is still removed by revoke() below. The handle
    // goes with it, cleared by the effect above when the DID disappears.
    setSession(null);

    if (!did) return;

    try {
      const { signOut } = await import('./oauth/client');
      await signOut(did);
    } catch (error) {
      // A failed revocation still leaves the user signed out locally. Surfacing
      // it would be misleading, so log and move on.
      console.error('Failed to revoke session:', error);
    }
  };

  const handleRestoreSession = async (did: string) => {
    if (!isClient) {
      throw new Error('Restore session can only be called on the client side');
    }

    const { restoreSession } = await import('./oauth/client');
    const restoredSession = await restoreSession(did);
    setSession(restoredSession);
    return restoredSession;
  };

  const contextValue: AuthContextType = {
    session,
    isAuthenticated: !!session,
    isLoading: isLoading || !isClient, // Keep loading until client-side hydration
    signIn: handleSignIn,
    reauthorize: handleReauthorize,
    signOut: handleSignOut,
    restoreSession: handleRestoreSession,
    postSignInPath,
    // Legacy compatibility - provide basic properties
    accessToken: session ? 'available' : null, // Session manages tokens internally
    refreshToken: session ? 'available' : null, // Session manages tokens internally
    did: did ?? null,
    handle,
    pdsEndpoint: null // Not exposed by the new OAuth client
  };

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
