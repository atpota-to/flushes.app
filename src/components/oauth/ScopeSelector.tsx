'use client';

import { useState } from 'react';
import {
  ALL_SCOPE_IDS,
  buildScopeString,
  GRANULAR_SCOPES,
  type ScopeId,
} from '@/lib/oauth/scopes';
import styles from './ScopeSelector.module.css';

interface Props {
  account: string;
  busy?: boolean;
  error?: string | null;
  onBack: () => void;
  onContinue: (scopeString: string) => void | Promise<void>;
}

/**
 * Step 2 of sign-in: the permission picker.
 *
 * All three write actions default to ticked. Unticking one produces a narrower
 * scope string, and the consent screen at the user's own PDS then shows and
 * grants only what was actually asked for. Everything here is scoped to the
 * `im.flushing.right.now` collection — nothing this app can request reaches
 * the rest of the user's repo.
 */
export default function ScopeSelector({
  account,
  busy,
  error,
  onBack,
  onContinue,
}: Props) {
  const [selected, setSelected] = useState<Set<ScopeId>>(
    new Set(ALL_SCOPE_IDS),
  );

  function toggle(id: ScopeId) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const readOnly = selected.size === 0;

  return (
    <form
      className={styles.form}
      onSubmit={(e) => {
        e.preventDefault();
        void onContinue(buildScopeString(selected));
      }}
    >
      <div className={styles.header}>
        <button
          type="button"
          onClick={onBack}
          disabled={busy}
          className={styles.backButton}
          aria-label="Back to handle entry"
        >
          ←
        </button>
        <div className={styles.headerText}>
          <h2 className={styles.title}>Choose what Flushes can do</h2>
          <p className={styles.account}>for {account}</p>
        </div>
      </div>

      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>Permissions</legend>
        <ul className={styles.list}>
          {GRANULAR_SCOPES.map((scope) => {
            const checked = selected.has(scope.id);
            return (
              <li key={scope.id}>
                <label
                  className={`${styles.row} ${checked ? styles.rowChecked : ''}`}
                >
                  <input
                    type="checkbox"
                    className={styles.checkbox}
                    checked={checked}
                    onChange={() => toggle(scope.id)}
                    disabled={busy}
                  />
                  <span className={styles.rowText}>
                    <span className={styles.rowLabel}>{scope.label}</span>
                    <span className={styles.rowHint}>{scope.hint}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>

      <p className={styles.note} aria-live="polite">
        {readOnly
          ? "You haven't granted any permissions, so you'll be signed in read-only: you can browse and see your stats, but not post."
          : 'Flushes can only ever touch your flushes. Reading is always allowed — records in your repo are public.'}
      </p>

      {error && (
        <div className={styles.error} role="alert">
          {error}
        </div>
      )}

      <button type="submit" disabled={busy} className={styles.submitButton}>
        {busy ? 'Redirecting…' : 'Continue to sign in'}
      </button>
    </form>
  );
}
