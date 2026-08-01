'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import ScopeSelector from '@/components/oauth/ScopeSelector';
import styles from './login.module.css';

type Step = 'handle' | 'scopes';

export default function LoginPage() {
  const router = useRouter();
  const { signIn } = useAuth();
  const [step, setStep] = useState<Step>('handle');
  const [handle, setHandle] = useState('');
  const [pendingAccount, setPendingAccount] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Step 1 → 2. No network yet: we only stash the account and show the picker.
  const handleContinue = (e: React.FormEvent) => {
    e.preventDefault();

    const trimmed = handle.trim();
    if (!trimmed) {
      setError('Please enter your handle or DID');
      return;
    }

    setError(null);
    setPendingAccount(trimmed);
    setStep('scopes');
  };

  // Step 2. Redirects out to the user's PDS, so on success nothing after the
  // await runs.
  const handleGrant = async (scopeString: string) => {
    setIsLoading(true);
    setError(null);

    try {
      await signIn(pendingAccount, scopeString);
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
        {step === 'handle' ? (
          <>
            <h1 className={styles.title}>Sign in to Flushes</h1>
            <p className={styles.subtitle}>
              Sign in with your Bluesky account
            </p>

            <form onSubmit={handleContinue} className={styles.form}>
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
                  Next you&apos;ll pick what Flushes is allowed to do, then
                  we&apos;ll send you to your server to approve it and bring you
                  right back.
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
                Continue
              </button>
            </form>
          </>
        ) : (
          <ScopeSelector
            account={pendingAccount}
            busy={isLoading}
            error={error}
            onBack={() => {
              setStep('handle');
              setError(null);
            }}
            onContinue={handleGrant}
          />
        )}

        <div className={styles.footer}>
          <button onClick={() => router.push('/')} className={styles.backButton}>
            ← Back to Home
          </button>
        </div>
      </div>
    </div>
  );
}
