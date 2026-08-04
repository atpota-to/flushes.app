'use client';

import { Skeleton } from './Skeleton';
import { useSoapTap } from '@/lib/useSoapTap';
import styles from './StreakBadge.module.css';

interface StreakBadgeProps {
  currentStreak: number;
  longestStreak: number;
  activeToday: boolean;
  loading?: boolean;
}

/**
 * Both numbers come out of `get_flusher_profile_stats` as jsonb, so the
 * `number` in the props type is a claim TypeScript cannot check at runtime: a
 * key the SQL did not emit arrives as `undefined` and renders "undefined days",
 * and a NaN renders "NaN days". `computeAchievements` guards the same fields
 * for the same reason; this is that guard at the other consumer.
 */
function safeDays(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * Pinned to en-US, like the milestone and achievement labels: this string is
 * produced once on the server and again during hydration, and a host-locale
 * `toLocaleString()` can group digits differently between the two, which React
 * reports as a hydration mismatch and throws the markup away.
 */
function formatDays(days: number): string {
  return days.toLocaleString('en-US');
}

function dayUnit(days: number): string {
  return days === 1 ? 'day' : 'days';
}

/**
 * The streak card.
 *
 * Three states, and the difference between the last two is the whole point of
 * the component: a streak of 12 that already counts today is safe, and a streak
 * of 12 that does not is one missed day from zero. `activeToday` is the only
 * thing that separates them — the streak counter itself reads 12 either way,
 * because the SQL lets a streak stand until the day after its last flush.
 */
export default function StreakBadge({
  currentStreak,
  longestStreak,
  activeToday,
  loading = false,
}: StreakBadgeProps) {
  const soap = useSoapTap(7);
  if (loading) {
    return (
      <div className={styles.card} aria-busy="true">
        {/* The skeletons are aria-hidden, so the wait is announced here. */}
        <span role="status" className={styles.visuallyHidden}>
          Loading streak
        </span>
        <div className={styles.hero}>
          {/* --r-pill, not the old --radius-full alias: same value today, but
              the alias is the design the port replaced. 2.5rem matches .emoji,
              which is deliberately not stepped up at any breakpoint so this
              placeholder occupies the real box. */}
          <Skeleton width="2.5rem" height="2.5rem" radius="var(--r-pill)" />
          <div className={styles.heroText}>
            <Skeleton width="7rem" height="2rem" />
            <Skeleton width="5.5rem" height="0.9rem" />
          </div>
        </div>
        <Skeleton width="11rem" height="0.9rem" />
      </div>
    );
  }

  const current = safeDays(currentStreak);
  const longest = safeDays(longestStreak);
  const alive = current > 0;
  const personalBest = alive && current >= longest;

  // A streak of zero *and* a flush today is not something the RPC can produce —
  // a flush today is a streak of one — but `/api/flushes/profile-stats` serves
  // shaped placeholder data when Supabase credentials are missing, and telling
  // someone to flush today when they already have is the one line here that
  // would read as broken rather than quiet.
  const nudge = activeToday
    ? 'Today counts. Come back tomorrow to make it a streak.'
    : 'Flush today to start one.';

  const emojiClass = alive ? styles.emoji : `${styles.emoji} ${styles.emojiIdle}`;
  const valueClass = alive
    ? `${styles.value} ${styles.valueActive}`
    : `${styles.value} ${styles.valueIdle}`;

  return (
    // A hero-sized card with nothing behind it; a tap gets soap.
    // See lib/useSoapTap.
    <div className={styles.card} onPointerDown={soap}>
      <div className={styles.hero}>
        <span className={emojiClass} aria-hidden="true">
          🧻
        </span>
        <div className={styles.heroText}>
          <p className={valueClass}>
            {alive ? (
              <>
                {formatDays(current)} <span className={styles.unit}>{dayUnit(current)}</span>
              </>
            ) : (
              'No active streak'
            )}
          </p>
          <p className={styles.label}>{alive ? 'Current streak' : nudge}</p>
        </div>
      </div>

      {/* The check glyph, not the green, is what says "safe" — the two states
          have to be distinguishable without perceiving colour. */}
      {alive &&
        (activeToday ? (
          <p className={styles.counted}>
            <span aria-hidden="true">✓</span> Counted today
          </p>
        ) : (
          <p className={styles.hint}>Flush today to keep it.</p>
        ))}

      {longest > 0 && (
        <p className={styles.longest}>
          Longest streak: {formatDays(longest)} {dayUnit(longest)}
          {personalBest && <span className={styles.best}>, your best yet</span>}
        </p>
      )}
    </div>
  );
}
