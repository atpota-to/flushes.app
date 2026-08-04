import { StreakBadge } from 'im-flushing';

/** The everyday state: a streak running, today already counted. */
export const OnAStreak = () => (
  <StreakBadge currentStreak={12} longestStreak={31} activeToday />
);

/**
 * Streak alive but today not flushed yet — the state the badge exists to
 * nag about, and visually the one that has to differ most from the above.
 */
export const TodayStillOpen = () => (
  <StreakBadge currentStreak={12} longestStreak={31} activeToday={false} />
);

/** Day one, where current and longest are the same number. */
export const FirstDay = () => (
  <StreakBadge currentStreak={1} longestStreak={1} activeToday />
);

/** A personal best being set — current has caught up with longest. */
export const MatchingBest = () => (
  <StreakBadge currentStreak={31} longestStreak={31} activeToday />
);

/** No streak at all. */
export const Broken = () => (
  <StreakBadge currentStreak={0} longestStreak={31} activeToday={false} />
);

export const Loading = () => (
  <StreakBadge currentStreak={0} longestStreak={0} activeToday={false} loading />
);
