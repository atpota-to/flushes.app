'use client';

import { useEffect, useState, Suspense } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import HomeSkeleton from '@/components/HomeSkeleton';
import styles from './callback.module.css';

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
  const { session, isLoading } = useAuth();
  const [error, setError] = useState<string | null>(null);

  // Home, the moment there is a session. replace() rather than push(): the
  // callback URL carries the OAuth response in its fragment and is not
  // somewhere the back button should be able to return to.
  useEffect(() => {
    if (session && !isLoading) {
      router.replace('/');
    }
  }, [session, isLoading, router]);

  // Handle cases where the OAuth flow fails
  useEffect(() => {
    // Check for error parameters in the URL
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      const urlError = urlParams.get('error');
      const errorDescription = urlParams.get('error_description');

      if (urlError) {
        console.error(`OAuth error in URL: ${urlError} - ${errorDescription}`);
        setError(`Authentication error: ${errorDescription || urlError}`);
        return;
      }

      // Also check hash params (since we use fragment mode)
      const hashParams = new URLSearchParams(window.location.hash.substring(1));
      const hashError = hashParams.get('error');
      const hashErrorDescription = hashParams.get('error_description');

      if (hashError) {
        console.error(`OAuth error in hash: ${hashError} - ${hashErrorDescription}`);
        setError(`Authentication error: ${hashErrorDescription || hashError}`);
        return;
      }
    }

    // If we're not loading and don't have a session after a reasonable time,
    // something went wrong
    if (!isLoading && !session) {
      const timer = setTimeout(() => {
        if (!session) {
          console.error('No session available after callback processing');
          setError('Failed to complete authentication. Please try again.');
        }
      }, 5000); // Wait 5 seconds for session to appear

      return () => clearTimeout(timer);
    }
  }, [isLoading, session]);

  if (error) {
    return (
      <div className={styles.container}>
        <div className={styles.errorContainer}>
          <h1>Authentication Error</h1>
          <p className={styles.error}>{error}</p>
          <button onClick={() => router.push('/auth/login')} className={styles.button}>
            Try Again
          </button>
          <button onClick={() => router.push('/')} className={styles.button}>
            Back to Home
          </button>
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
