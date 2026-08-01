'use client';

import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { OAuthSession } from '@atproto/oauth-client-browser';

interface AuthContextType {
  session: OAuthSession | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  /**
   * Start the OAuth flow. `scope` is the runtime-requested scope string built
   * by the permission picker; it must be a subset of METADATA_SCOPE. Omitting
   * it requests the full superset.
   */
  signIn: (handle: string, scope?: string) => Promise<void>;
  signOut: () => Promise<void>;
  restoreSession: (did: string) => Promise<OAuthSession>;
  // Legacy compatibility properties for existing code
  accessToken: string | null;
  refreshToken: string | null;
  did: string | null;
  handle: string | null;
  pdsEndpoint: string | null;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [session, setSession] = useState<OAuthSession | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isClient, setIsClient] = useState(false);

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

  const handleSignIn = async (handle: string, scope?: string) => {
    if (!isClient) {
      throw new Error('Sign in can only be called on the client side');
    }

    const { signIn } = await import('./oauth/client');
    await signIn(handle, scope);
    // signIn resolves by navigating away, so nothing after this runs.
  };

  const handleSignOut = async () => {
    if (!isClient) {
      throw new Error('Sign out can only be called on the client side');
    }

    const did = session?.sub;

    // Drop local state first so the UI updates even if the network revoke
    // fails; the stored session is still removed by revoke() below.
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
    signOut: handleSignOut,
    restoreSession: handleRestoreSession,
    // Legacy compatibility - provide basic properties
    accessToken: session ? 'available' : null, // Session manages tokens internally
    refreshToken: session ? 'available' : null, // Session manages tokens internally
    did: session?.sub || null,
    handle: null, // Will be fetched by components when needed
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
