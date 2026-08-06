'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import styles from './admin.module.css';
import DonorPanel from './DonorPanel';
import PastGoalsField from './PastGoalsField';
import UpdatePanel from './UpdatePanel';
import FundraiserBar from '@/components/FundraiserBar';
import { useAuth } from '@/lib/auth-context';
import { errorMessage } from '@/lib/fetch-json';
import { SCOPE_UPGRADE_REQUIRED } from '@/lib/scope-error';
import { refreshFundraiserTotal, useFundraiserTotal } from '@/lib/useFundraiserTotal';
import {
  formatGoalList,
  goalRowFigures,
  toGoalRows,
  wholeDollars,
  type GoalRow,
} from '@/lib/past-goals';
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
 * The whole admin surface of this site, and it is three panels: a form of
 * figures, a list, and a composer that writes nothing. The rule this page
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
  /**
   * The goals this campaign has had before, one row each.
   *
   * Maintained automatically — publishing a changed goal files the outgoing
   * one here — and editable anyway, because an automatic list with no way to
   * correct it is a list that is wrong forever the first time somebody fat-
   * fingers the goal field and publishes.
   */
  const [pastGoals, setPastGoals] = useState<GoalRow[]>([]);
  /**
   * Whether publishing a changed goal files the outgoing one.
   *
   * On by default, because filing it is the point of the whole feature and
   * having to remember a checkbox to get it would defeat that. It can be turned
   * off for the one case where the goal is changing but no goal was ever really
   * held: correcting a figure that was published by mistake. Filing $5,000 as a
   * goal this campaign passed, because $5,000 was briefly in the box by
   * accident, would put a permanent mark on the bar for something that never
   * happened.
   */
  const [fileOutgoing, setFileOutgoing] = useState(true);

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
      setPastGoals(toGoalRows(total?.pastGoalsUsd ?? []));
      setReading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [isAdmin, session]);

  /* --------------------------------------------------------------------
   * What the boxes currently say, read once
   *
   * Derived above the handler rather than inside it, so the notice the page
   * shows and the figure the write files come from the same expression and
   * cannot drift apart. Every one of these is null while its box holds
   * something that is not a figure yet, which is every keystroke of typing one.
   * ----------------------------------------------------------------- */

  const typedRaised = wholeDollars(raised, 0);
  const typedGoal = wholeDollars(goal, 1);

  /**
   * The goal that pressing Publish would file as a past one, or null.
   *
   * Null when nothing has been published yet: without a record there is no
   * outgoing goal, only a first one.
   */
  const outgoingGoal =
    current !== null && typedGoal !== null && typedGoal !== current.goalUsd
      ? current.goalUsd
      : null;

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

    const typedPastGoals = goalRowFigures(pastGoals);
    if (typedPastGoals === null) {
      // Which row is wrong is said under the row itself; this only has to say
      // that something is, and that nothing was written.
      setError('One of the past goals is not a whole dollar figure. Nothing was published.');
      return;
    }

    // Filing the outgoing goal is the whole reason this list exists, and it
    // happens here rather than in an onChange on the goal field: until Publish
    // is pressed, changing the goal box is somebody typing, not a decision.
    //
    // Any change files it, not only an increase. A goal that was lowered is
    // still a goal this campaign declared, and the bar already declines to draw
    // a mark at or past the current goal — so recording it costs nothing today
    // and is the honest history if the goal ever climbs back over it.
    const pastGoalsUsd =
      outgoingGoal !== null && fileOutgoing
        ? [...typedPastGoals, outgoingGoal]
        : typedPastGoals;

    setSaving(true);
    try {
      const { writeFundraiserTotal } = await import('@/lib/api-client');
      const total = await writeFundraiserTotal(session, {
        raisedUsd,
        goalUsd,
        pastGoalsUsd,
      });

      setCurrent(total);
      // Rebuilt from the saved record rather than left as typed, because the
      // write path dedupes, sorts and drops the current goal — so this is the
      // one moment the rows can be made to show the list that actually exists.
      setPastGoals(toGoalRows(total.pastGoalsUsd));
      // The outgoing goal has now been filed, and the record it was outgoing
      // FROM is the one just written. Left on, the checkbox would be armed
      // against a goal that is no longer going anywhere.
      setFileOutgoing(true);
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
          Raised and Goal are used only when the automatic read fails. Read them
          off{' '}
          <a href={FUNDRAISER_SOURCE} target="_blank" rel="noopener noreferrer">
            the fundraiser page
          </a>{' '}
          and put them in as whole dollars. Saving writes one record to
          @{ADMIN_HANDLE}&rsquo;s Atmosphere account, stamped with the time you saved. That
          stamp is what gets shown beside the total when this record is the one
          in use.
        </p>
        {/* Past goals is the exception to the sentence above, and the exception
            is worth stating: GoFundMe Pro reports the goal it is on today and
            nothing about the ones before it, so this list is the only record
            that they happened — read on every page load, not only when the
            automatic read is down. */}
        <p className={styles.help}>
          Past goals is different: it is used all the time, not only as a
          fallback. The fundraiser page only ever reports the goal it is on now,
          so raising the goal there would wipe out the one that was met. This
          list is what keeps it, and every figure in it below the current goal
          gets a mark on the bar.
        </p>

        {reading ? (
          <p className={styles.muted}>Reading the record&hellip;</p>
        ) : current === null ? (
          <p className={styles.muted}>
            Nothing published yet. Worth doing once, so there is something to
            fall back to.
          </p>
        ) : (
          /* What is on the record right now, past goals included — so the rows
             below can be compared against what they would replace rather than
             being the only version of the list on screen. */
          <p className={styles.muted}>
            Currently {formatUsd(current.raisedUsd)} of{' '}
            {formatUsd(current.goalUsd)}, past goals{' '}
            {formatGoalList(current.pastGoalsUsd)}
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

        {/* The list itself, and every row says where it lands on the track and
            whether the money is past it. Outside .fields, which is the
            two-column grid the pair above sit in — this is a stack of rows and
            wants the panel's full width. */}
        <PastGoalsField
          rows={pastGoals}
          onChange={setPastGoals}
          goalUsd={typedGoal}
          raisedUsd={typedRaised}
          disabled={saving || reading}
        />

        {/* Says what Publish is about to file, before it files it, and offers
            the way out. The goal moving is rare and consequential — it is the
            one edit here that changes what the bar says about the past, not
            just what it shows now — so it should neither happen as a silent
            side effect of a number changing in a box nor be impossible to
            decline. */}
        <div aria-live="polite" className={styles.block}>
          {outgoingGoal !== null && (
            <label className={styles.fileOutgoing}>
              <input
                type="checkbox"
                checked={fileOutgoing}
                onChange={(event) => setFileOutgoing(event.target.checked)}
                disabled={saving || reading}
              />
              <span>
                File {formatUsd(outgoingGoal)} as a past goal. Leave this on
                unless the goal on the record was wrong — a figure published by
                mistake was never a goal this campaign held, and filing it would
                mark the bar for something that did not happen.
              </span>
            </label>
          )}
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
