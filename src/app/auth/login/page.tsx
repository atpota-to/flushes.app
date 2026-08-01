'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import styles from './login.module.css';

export default function LoginPage() {
  const router = useRouter();
  const { signIn } = useAuth();
  const [handle, setHandle] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();

    const trimmed = handle.trim();
    if (!trimmed) {
      setError('Please enter your handle or DID');
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      // Redirects out to the user's PDS, so nothing after this runs on success.
      await signIn(trimmed);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to start login process',
      );
      setIsLoading(false);
    }
  };

  return (
    <div className={styles.container}>
      <div className={styles.loginBox}>
        <h1 className={styles.title}>Sign in to Flushes</h1>
        <p className={styles.subtitle}>Sign in with your Bluesky account</p>

        <form onSubmit={handleLogin} className={styles.form}>
          <div className={styles.inputGroup}>
            <label htmlFor="handle" className={styles.label}>
              Handle or DID
            </label>
            <input
              id="handle"
              type="text"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              placeholder="alice.bsky.social"
              className={styles.input}
              disabled={isLoading}
              autoComplete="username"
              autoFocus
            />
            <p className={styles.hint}>
              We&apos;ll send you to your server to approve access to your
              flushes, then bring you right back.
            </p>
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
        </form>

        <div className={styles.footer}>
          <button onClick={() => router.push('/')} className={styles.backButton}>
            ← Back to Home
          </button>
        </div>
      </div>
    </div>
  );
}
