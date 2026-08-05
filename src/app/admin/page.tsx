'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import styles from './admin.module.css';
import DonorPanel from './DonorPanel';
import UpdatePanel from './UpdatePanel';
import FundraiserBar from '@/components/FundraiserBar';
import { useAuth } from '@/lib/auth-context';
import { errorMessage } from '@/lib/fetch-json';
import { SCOPE_UPGRADE_REQUIRED } from '@/lib/scope-error';
import { refreshFundraiserTotal, useFundraiserTotal } from '@/lib/useFundraiserTotal';
import {
  ADMIN_DID,
  ADMIN_HANDLE,
  FUNDRAISER_SOURCE,
  GOAL_USD,
  ORG_NAME,
  formatAsOf,
  formatUsd,
  type FundraiserRecord,
} from '@/lib/fundraiser';

/**
 * The fundraiser's running total, who has been marked as a donor, and the text
 * of the next update post.
 *
 * The whole admin surface of this site, and it is three panels: a form with two
 * number fields, a list, and a composer that writes nothing. The rule this page
 * is held to is that everything on it is either the fundraiser or the way the
 * site talks about itself — the only things about Flushes that need changing
 * more often than a deploy. There is still no moderation queue here and no
 * settings, and nothing on this page can touch a flush, a reaction or a reply.
 *
 * The second panel is a claim about somebody else, which is a different kind of
 * thing from the first and is treated as one: see the header of DonorPanel for
 * the two mistakes it is arranged around, and lib/donors for why the record
 * exists at all.
 *
 * The third is the odd one out and is the least dangerous thing here. It reads
 * two public routes, assembles a string, and hands it to the clipboard or to
 * Bluesky's composer; it has no session, no write path and nothing to get
 * wrong that a person cannot see in the box before they press anything.
 *
 * On which: the gate below is a UI gate and nothing more. Every check here is
 * in the browser and could be edited out by anybody who opened the console —
 * and it would gain them nothing, because every write goes to the signer's OWN
 * repo, and every read in the app looks only in ADMIN_DID's. Somebody who
 * defeated this gate could write a fundraiser record, or a record naming
 * somebody a donor, into their own repo, where nothing would ever read it. The
 * real boundary is the PDS, it was never ours, and that is the good version of
 * this: there is no admin password on this site to leak, because there is no
 * admin account on this site — only an atproto account that happens to be the
 * one the site reads from.
 */
export default function AdminPage() {
  const { isAuthenticated, isLoading: authLoading, session } = useAuth();
  const isAdmin = Boolean(session && session.sub === ADMIN_DID);

  /**
   * What the site is showing everybody else, through the same route and the
   * same store every other surface reads. Carries which source won, which is
   * the one thing on this page worth checking regularly.
   */
  const live = useFundraiserTotal();

  /** The fallback record as it currently stands, read straight from the repo. */
  const [current, setCurrent] = useState<FundraiserRecord | null>(null);
  const [reading, setReading] = useState(true);

  // Held as strings, not numbers. A controlled number input whose state is a
  // number cannot represent an empty field or a half-typed one — clearing it to
  // retype puts NaN in state, and React writes that back as "NaN" in the box.
  const [raised, setRaised] = useState('');
  const [goal, setGoal] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Prefill from the repo rather than from /api/fundraiser/total, which is
  // cached for five minutes: the one person who must not be shown a stale
  // figure is the one about to overwrite it.
  useEffect(() => {
    if (!isAdmin || !session) return;

    let cancelled = false;
    void (async () => {
      const { readFundraiserTotal } = await import('@/lib/api-client');
      const total = await readFundraiserTotal(session);
      if (cancelled) return;

      setCurrent(total);
      setRaised(total === null ? '' : String(total.raisedUsd));
      setGoal(String(total?.goalUsd ?? GOAL_USD));
      setReading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [isAdmin, session]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!session) return;

    setError(null);
    setSaved(false);

    const raisedUsd = Number(raised.trim());
    const goalUsd = Number(goal.trim());

    // Checked here as well as in the write function, because the messages are
    // different jobs: these name the field the person is looking at, the ones
    // in api-client stop a bad record being written by any caller at all.
    if (raised.trim() === '' || !Number.isFinite(raisedUsd) || raisedUsd < 0) {
      setError('Raised has to be a whole number of dollars, 0 or more.');
      return;
    }
    if (goal.trim() === '' || !Number.isFinite(goalUsd) || goalUsd < 1) {
      setError('Goal has to be a whole number of dollars, 1 or more.');
      return;
    }

    setSaving(true);
    try {
      const { writeFundraiserTotal } = await import('@/lib/api-client');
      const total = await writeFundraiserTotal(session, { raisedUsd, goalUsd });

      setCurrent(total);
      // Ask the route again, past its cache, rather than assuming the figures
      // just saved are the ones the site will show. With the automatic read
      // working they are not — the record is the fallback — and this page is
      // the one place that must not misreport which source is in use.
      await refreshFundraiserTotal();
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  /* --------------------------------------------------------------------
   * The three ways in that are not the form
   * ----------------------------------------------------------------- */

  if (authLoading) {
    // Nothing rather than a spinner: restoring a session takes a moment, and
    // "you are not allowed here" flashed at the account that is allowed here
    // is the one wrong answer this page can give.
    return <div className={styles.container} aria-busy="true" />;
  }

  if (!isAuthenticated) {
    return (
      <div className={styles.container}>
        <div className={styles.header}>
          <h1 className={styles.title}>Admin</h1>
          <p className={styles.subtitle}>
            Sign in as @{ADMIN_HANDLE} to publish the fundraiser total.
          </p>
        </div>
        <div className={styles.panel}>
          <Link href="/login" className={styles.action}>
            Sign in
          </Link>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className={styles.container}>
        <div className={styles.header}>
          <h1 className={styles.title}>Admin</h1>
          {/* Says which account, rather than "access denied". There is nothing
              to deny access to — the page is a form that writes to one repo —
              and somebody who arrived here signed in as themselves has almost
              certainly just followed a link and wants to know why it is not
              for them. */}
          <p className={styles.subtitle}>
            This page publishes the fundraiser total, and only @{ADMIN_HANDLE} can
            do that.
          </p>
        </div>
        <div className={styles.panel}>
          <Link href="/donate" className={styles.action}>
            Go to the fundraiser
          </Link>
        </div>
      </div>
    );
  }

  /* --------------------------------------------------------------------
   * The form
   * ----------------------------------------------------------------- */

  const publishedAt = formatAsOf(current?.updatedAt ?? null);

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <h1 className={styles.title}>Admin</h1>
        {/* Not "the {ORG_NAME} fundraiser": the org's own name starts with an
            article, so that reads "the The Trevor Project fundraiser". */}
        <p className={styles.subtitle}>
          What the fundraiser has raised for {ORG_NAME}, where the site is
          reading it from, and what to post about it.
        </p>
      </div>

      {/* Which source won, which is the only thing on this page that needs
          watching day to day. The automatic read is expected to be the answer;
          seeing "the published record" here means it has stopped working and
          the figures below are now what the site is showing. */}
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>Showing on the site now</h2>

        {live.loading ? (
          <p className={styles.muted}>Checking&hellip;</p>
        ) : live.total === null ? (
          <p className={styles.muted}>
            Neither source answered, so the bar is showing the goal and the ask
            with no progress on it. Publishing below will fix that even if the
            automatic read stays down.
          </p>
        ) : (
          <>
            <p className={styles.published}>
              <strong>{formatUsd(live.total.raisedUsd)}</strong> of{' '}
              {formatUsd(live.total.goalUsd)}
            </p>
            <p className={live.total.source === 'live' ? styles.ok : styles.warn}>
              {live.total.source === 'live' ? (
                <>
                  Read automatically from GoFundMe Pro. Nothing below needs
                  touching; this updates itself within five minutes of a
                  donation.
                </>
              ) : (
                <>
                  The automatic read is not answering, so this is the published
                  record. Keep it current below until it recovers.
                </>
              )}
            </p>
          </>
        )}

        {/* The bar as everybody else sees it, reading the same shared store —
            the actual component, not a mock-up of one. */}
        <div className={styles.preview}>
          <FundraiserBar />
        </div>
      </section>

      <form className={styles.panel} onSubmit={handleSubmit}>
        <h2 className={styles.panelTitle}>Fallback record</h2>
        <p className={styles.help}>
          Used only when the automatic read fails. Read both figures off{' '}
          <a href={FUNDRAISER_SOURCE} target="_blank" rel="noopener noreferrer">
            the fundraiser page
          </a>{' '}
          and put them in as whole dollars. Saving writes one record to
          @{ADMIN_HANDLE}&rsquo;s Atmosphere account, stamped with the time you saved. That
          stamp is what gets shown beside the total when this record is the one
          in use.
        </p>

        {reading ? (
          <p className={styles.muted}>Reading the record&hellip;</p>
        ) : current === null ? (
          <p className={styles.muted}>
            Nothing published yet. Worth doing once, so there is something to
            fall back to.
          </p>
        ) : (
          <p className={styles.muted}>
            Currently {formatUsd(current.raisedUsd)} of{' '}
            {formatUsd(current.goalUsd)}
            {publishedAt ? <>, saved {publishedAt}</> : null}
          </p>
        )}

        <div className={styles.fields}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Raised (USD)</span>
            {/* inputMode="numeric" so a phone offers the number pad, and
                type="text" rather than type="number" — a number input scrolls
                its value when the wheel passes over a focused field, which on
                a page whose entire purpose is one figure is a genuinely bad
                way to lose one. */}
            <input
              className={styles.input}
              type="text"
              inputMode="numeric"
              value={raised}
              onChange={(event) => setRaised(event.target.value)}
              placeholder="0"
              disabled={saving || reading}
            />
          </label>

          <label className={styles.field}>
            <span className={styles.fieldLabel}>Goal (USD)</span>
            <input
              className={styles.input}
              type="text"
              inputMode="numeric"
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              placeholder={String(GOAL_USD)}
              disabled={saving || reading}
            />
          </label>
        </div>

        <button type="submit" className={styles.save} disabled={saving || reading}>
          {saving ? 'Publishing…' : 'Publish'}
        </button>

        <div role="alert">
          {error && (
            <p className={styles.error}>
              {error === SCOPE_UPGRADE_REQUIRED ? (
                <>
                  This session predates the fundraiser record and cannot write
                  it. Sign out, sign back in, and try again; the new grant only
                  arrives with a fresh authorization.
                </>
              ) : (
                error
              )}
            </p>
          )}
        </div>

        <div aria-live="polite">
          {saved && (
            <p className={styles.success}>
              Published. The site&rsquo;s own pages read a cached copy, so it can take
              up to five minutes for the new figure to appear for everybody else.
            </p>
          )}
        </div>
      </form>

      {/* `session &&` rather than the `isAdmin` above it, which TypeScript
          cannot narrow a nullable session through — and the panel needs the
          session itself, not the verdict about it. */}
      {session && <DonorPanel session={session} />}

      {/* Last, and takes no session at all: it reads two public routes and
          writes a string. Behind the same gate as the rest of the page only
          because this is where it is useful, not because anything about it
          needs protecting. */}
      <UpdatePanel />
    </div>
  );
}
