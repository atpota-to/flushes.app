'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { OAuthSession } from '@atproto/oauth-client-browser';
import styles from './admin.module.css';
import ActorPicker from '@/components/ActorPicker';
import { errorMessage } from '@/lib/fetch-json';
import { ADMIN_HANDLE } from '@/lib/fundraiser';
import { SCOPE_UPGRADE_REQUIRED } from '@/lib/scope-error';
import { refreshDonors } from '@/lib/useDonors';
import { DONOR_EMOJI, formatVerifiedAt, type DonorVerification } from '@/lib/donors';
import type { ActorSuggestion } from '@/lib/useActorTypeahead';

/**
 * Who is marked as a fundraiser donor, and the two things that can be done
 * about it.
 *
 * Every row here is a public statement, in the site's own repo, that a named
 * account gave money to a charity. That is the one thing this screen is for and
 * the one thing worth being careful about, so the panel is arranged around the
 * two mistakes that matter rather than around the two operations:
 *
 *   - **The wrong person.** A donor is recorded against a DID, and the only way
 *     to get one into this component is to choose an account out of the
 *     directory. There is no free-text field, so no handle typed one character
 *     wrong can become a record — see the note at the top of ActorPicker.
 *   - **Somebody who did not ask.** Nothing technical can prevent that, so the
 *     panel says it in words, next to the control, every time. Flushes never
 *     learns who donated — see the header of lib/donations.ts — so a name only
 *     reaches this screen because its owner said so.
 *
 * Removing is one click and a confirmation, and the record is gone from the
 * network on the same terms as anybody's flush: deleted from the repo, and
 * every index that mirrored it sees the deletion.
 */

interface DonorPanelProps {
  /** The signed-in session, already checked to be the site's own account. */
  session: OAuthSession;
}

/** "Already marked on August 5, 2026." — or without the date, if it is unreadable. */
function alreadyMarked(donor: DonorVerification): string {
  const on = formatVerifiedAt(donor.createdAt);
  return on ? `Already marked on ${on}.` : 'Already marked.';
}

export default function DonorPanel({ session }: DonorPanelProps) {
  /** The records as they stand in the repo, newest first. */
  const [donors, setDonors] = useState<DonorVerification[]>([]);
  const [reading, setReading] = useState(true);
  const [readError, setReadError] = useState<string | null>(null);

  /** The account picked out of the directory, waiting to be recorded. */
  const [chosen, setChosen] = useState<ActorSuggestion | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  /** Which row has asked "are you sure", if any. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const { listDonorVerifications } = await import('@/lib/api-client');
        const list = await listDonorVerifications(session);
        if (!cancelled) setDonors(list);
      } catch (err) {
        // A read that fails leaves the list empty, and the panel says so rather
        // than showing an empty list — "nobody is recorded" and "we could not
        // read the collection" look identical otherwise, and only one of them
        // means the add button is safe to use.
        if (!cancelled) setReadError(errorMessage(err));
      } finally {
        if (!cancelled) setReading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [session]);

  /** Already recorded? Asked of the list this component holds, by DID. */
  const existing = chosen ? donors.find((donor) => donor.subject === chosen.did) : undefined;

  const handleSelect = useCallback((actor: ActorSuggestion) => {
    setChosen(actor);
    setError(null);
    setSaved(null);
  }, []);

  const handleRecord = async () => {
    if (!chosen || existing) return;

    setError(null);
    setSaved(null);
    setSaving(true);

    try {
      const { createDonorVerification } = await import('@/lib/api-client');
      const donor = await createDonorVerification(session, {
        subject: chosen.did,
        handle: chosen.handle,
      });

      // Prepended rather than re-read: the record is newest, the list is newest
      // first, and a second listRecords against a PDS that has just accepted a
      // write is a round trip to be told what we already know.
      setDonors((current) => [donor, ...current]);
      setSaved(`@${chosen.handle} is marked as a donor.`);
      setChosen(null);
      // The badge everywhere else is served from a five-minute cache; this asks
      // past it, so the person who made the change is the one who sees it.
      void refreshDonors();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (donor: DonorVerification) => {
    setError(null);
    setSaved(null);
    setRemoving(donor.uri);

    try {
      const { deleteDonorVerification } = await import('@/lib/api-client');
      await deleteDonorVerification(session, donor.uri);

      setDonors((current) => current.filter((entry) => entry.uri !== donor.uri));
      setSaved(
        donor.handle
          ? `@${donor.handle} is no longer marked as a donor.`
          : 'That verification has been removed.',
      );
      void refreshDonors();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRemoving(null);
      setConfirming(null);
    }
  };

  return (
    <section className={styles.panel}>
      <h2 className={styles.panelTitle}>Fundraiser donors</h2>

      <p className={styles.help}>
        Each of these is a record in @{ADMIN_HANDLE}&rsquo;s Atmosphere account
        saying that an account gave to the fundraiser, and it puts a{' '}
        {DONOR_EMOJI} sticker on their flushes and a badge on their profile.
        Flushes never learns who donated, so only add somebody who has asked to be
        marked.
      </p>

      <ActorPicker
        label="Find an account"
        placeholder="Search a handle"
        disabled={saving}
        onSelect={handleSelect}
      />

      {/* The chosen account, held between picking and recording. It shows the
          DID as well as the handle, because the DID is what the record will
          carry and this is the last screen where the difference between two
          similar handles is still cheap. */}
      {chosen && (
        <div className={styles.chosen}>
          <div className={styles.chosenWho}>
            <p className={styles.chosenHandle}>@{chosen.handle}</p>
            <p className={styles.did}>{chosen.did}</p>
          </div>

          {existing ? (
            // Built as one string rather than assembled in JSX: a conditional
            // fragment before a full stop is where a stray space comes from.
            <p className={styles.muted}>{alreadyMarked(existing)}</p>
          ) : (
            <button
              type="button"
              className={styles.save}
              onClick={() => void handleRecord()}
              disabled={saving}
            >
              {saving ? 'Recording…' : 'Mark as a donor'}
            </button>
          )}
        </div>
      )}

      {/* The two feedback regions, always mounted so that a message inserted
          into one is announced rather than merely appearing, and collapsed by
          `.feedback:empty` while there is nothing in them — a flex column with
          a gap spaces empty children as generously as full ones, which put a
          hole between the picker and the list. */}
      <div className={styles.feedback} role="alert">
        {error && (
          <p className={styles.error}>
            {error === SCOPE_UPGRADE_REQUIRED ? (
              <>
                This session predates the donor record and cannot write it. Sign
                out, sign back in, and try again; the new grant only arrives with
                a fresh authorization.
              </>
            ) : (
              error
            )}
          </p>
        )}
      </div>

      {/* `role="status"` rather than a bare `aria-live="polite"`, because this
          container is display:none while empty: a status region is announced on
          insertion by every major screen reader, so the announcement does not
          rest on the container having been visible beforehand. */}
      <div className={styles.feedback} role="status">
        {saved && (
          <p className={styles.success}>
            {saved} Everybody else reads a cached copy, so it can take up to five
            minutes to appear for them.
          </p>
        )}
      </div>

      {/* The list itself. */}
      {reading ? (
        <p className={styles.muted}>Reading the records&hellip;</p>
      ) : readError ? (
        <p className={styles.error}>Could not read the donor records: {readError}</p>
      ) : donors.length === 0 ? (
        <p className={styles.muted}>Nobody is marked as a donor yet.</p>
      ) : (
        <>
          <p className={styles.muted}>
            {donors.length === 1 ? '1 donor' : `${donors.length} donors`}, newest first.
          </p>

          <ul className={styles.donorList}>
            {donors.map((donor) => {
              const verifiedAt = formatVerifiedAt(donor.createdAt);
              const isConfirming = confirming === donor.uri;
              const isRemoving = removing === donor.uri;

              return (
                <li key={donor.uri} className={styles.donorRow}>
                  <div className={styles.donorWho}>
                    {donor.handle ? (
                      <Link
                        href={`/profile/${encodeURIComponent(donor.handle)}`}
                        className={styles.donorHandle}
                      >
                        @{donor.handle}
                      </Link>
                    ) : (
                      // A record written without a label, or with one this build
                      // could not read. The DID below is the record either way.
                      <span className={styles.donorHandle}>No handle recorded</span>
                    )}
                    <span className={styles.did}>{donor.subject}</span>
                    {verifiedAt && <span className={styles.donorDate}>Marked {verifiedAt}</span>}
                  </div>

                  {isConfirming ? (
                    <div className={styles.confirm}>
                      <button
                        type="button"
                        className={styles.cancel}
                        onClick={() => setConfirming(null)}
                        disabled={isRemoving}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className={styles.removeConfirm}
                        onClick={() => void handleRemove(donor)}
                        disabled={isRemoving}
                      >
                        {isRemoving ? 'Removing…' : 'Remove'}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={styles.remove}
                      onClick={() => setConfirming(donor.uri)}
                      // Named rather than bare, because there is one of these
                      // per row and "Remove" alone is the same accessible name
                      // on all of them.
                      aria-label={
                        donor.handle
                          ? `Remove @${donor.handle} from the donor list`
                          : `Remove ${donor.subject} from the donor list`
                      }
                    >
                      Remove
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
