'use client';

import { useEffect, useState, Suspense } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import Link from 'next/link';
import HomeSkeleton from '@/components/HomeSkeleton';
import skeleton from '@/components/Skeleton.module.css';

/**
 * What went wrong, in a sentence somebody can act on.
 *
 * The authorization server sends a code and, optionally, its own
 * `error_description`. That description is written for whoever is integrating
 * against the server, not for the person who just pressed a button: this screen
 * used to print it verbatim under "Authentication Error", so a declined consent
 * screen — much the most common way to arrive here, and not an error at all —
 * read as a fault in the app.
 *
 * The codes are RFC 6749 §4.1.2.1 plus the two OpenID adds. Anything unmapped
 * falls through to the generic line; the raw pair still goes to console.error,
 * which is where it is useful.
 */
const OAUTH_MESSAGES: Readonly<Record<string, string>> = {
  access_denied:
    'You turned down the request at your server, so nothing was granted and nothing changed.',
  invalid_scope:
    'Your server would not grant one of the permissions Flushes asked for, so the sign-in stopped there.',
  invalid_request:
    'Your server did not recognise the request. This usually means the sign-in was left open long enough to go stale.',
  unauthorized_client:
    'Your server will not sign this app in. If you host your own, check that it can reach flushes.app to read the client metadata.',
  unsupported_response_type:
    'Your server does not support the kind of sign-in Flushes uses.',
  server_error:
    'Your server hit an error of its own partway through. Trying again usually clears it.',
  temporarily_unavailable:
    'Your server is busy or down for maintenance. It is worth trying again in a few minutes.',
  login_required: 'Your server needs you to log in there first, then come back.',
  consent_required: 'Your server needs you to approve the request before it can finish.',
};

const GENERIC_FAILURE =
  'The sign-in did not finish. Nothing was granted, and trying again is safe.';

function explainOauthError(code: string): string {
  return OAUTH_MESSAGES[code] ?? GENERIC_FAILURE;
}

/**
 * There is no longer a screen here to look at.
 *
 * This route used to announce itself — a spinner under "Processing login...",
 * then a green tick under "Welcome back!", then a second of nothing before it
 * moved. Three states, none of which the user asked for; they asked to sign
 * in. What they see now is the home page with its content still loading, and
 * the moment the session lands they are on the real one. The only thing that
 * still gets a screen of its own is a failure, which needs explaining.
 */
function CallbackHandler() {
  const router = useRouter();
  const { session, isLoading, postSignInPath } = useAuth();
  const [error, setError] = useState<string | null>(null);

  // Home, the moment there is a session — unless whatever started the flow
  // asked to come back somewhere, which is what /settings does when it sends
  // somebody to widen an old grant. Landing them on the feed after that would
  // make a one-tap fix into a fix plus a hunt for the page they were on.
  //
  // replace() rather than push(): the callback URL carries the OAuth response
  // in its fragment and is not somewhere the back button should return to.
  // `postSignInPath` is already checked to be a same-origin path in
  // auth-context; see the note there for why that check exists.
  useEffect(() => {
    if (session && !isLoading) {
      router.replace(postSignInPath ?? '/');
    }
  }, [session, isLoading, postSignInPath, router]);

  // Handle cases where the OAuth flow fails
  useEffect(() => {
    // Check for error parameters in the URL
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      const urlError = urlParams.get('error');
      const errorDescription = urlParams.get('error_description');

      if (urlError) {
        // The raw pair to the console, where it helps; a sentence to the screen.
        console.error(`OAuth error in URL: ${urlError} - ${errorDescription}`);
        setError(explainOauthError(urlError));
        return;
      }

      // Also check hash params (since we use fragment mode)
      const hashParams = new URLSearchParams(window.location.hash.substring(1));
      const hashError = hashParams.get('error');
      const hashErrorDescription = hashParams.get('error_description');

      if (hashError) {
        console.error(`OAuth error in hash: ${hashError} - ${hashErrorDescription}`);
        setError(explainOauthError(hashError));
        return;
      }
    }

    // If we're not loading and don't have a session after a reasonable time,
    // something went wrong
    if (!isLoading && !session) {
      const timer = setTimeout(() => {
        if (!session) {
          console.error('No session available after callback processing');
          setError(GENERIC_FAILURE);
        }
      }, 5000); // Wait 5 seconds for session to appear

      return () => clearTimeout(timer);
    }
  }, [isLoading, session]);

  if (error) {
    // The same shape as error.tsx and not-found.tsx, from the same stylesheet:
    // this screen had a heading, two buttons and a fourth name for the feed all
    // of its own.
    return (
      <div className={skeleton.statusScreen}>
        <p className={skeleton.statusEmoji} aria-hidden="true">
          🔑
        </p>
        <h1 className={skeleton.statusTitle}>That sign-in did not finish</h1>
        <p className={skeleton.statusBody}>{error}</p>
        <div className={skeleton.statusActions}>
          <button
            type="button"
            onClick={() => router.push('/login')}
            className={skeleton.statusButton}
          >
            Try again
          </button>
          <Link href="/" className={skeleton.statusLink}>
            Back to the feed
          </Link>
        </div>
      </div>
    );
  }

  return <HomeSkeleton label="Signing you in" />;
}

// Main export with Suspense boundary
export default function CallbackPage() {
  return (
    <Suspense fallback={<HomeSkeleton label="Signing you in" />}>
      <CallbackHandler />
    </Suspense>
  );
}
