import { AchievementGrid } from 'im-flushing';

// Real badges from src/lib/achievements.ts, with the progress values a
// mid-way account would have. The component does a stable partition —
// unlocked first, source order preserved — so this list is deliberately
// interleaved to show that happening.
const ACHIEVEMENTS = [
  {
    id: 'first-flush',
    name: 'First Flush',
    description: 'Post your first flush',
    emoji: '🚽',
    progress: 1,
    unlocked: true,
    detail: '1 / 1 flushes',
  },
  {
    id: 'century',
    name: 'Century Club',
    description: '100 flushes',
    emoji: '💯',
    progress: 0.62,
    unlocked: false,
    detail: '62 / 100 flushes',
  },
  {
    id: 'streak-3',
    name: 'On a Roll',
    description: '3-day streak',
    emoji: '🧻',
    progress: 1,
    unlocked: true,
    detail: '3 / 3 days',
  },
  {
    id: 'five-hundred',
    name: 'Regular',
    description: '500 flushes',
    emoji: '🏆',
    progress: 0.124,
    unlocked: false,
    detail: '62 / 500 flushes',
  },
  {
    id: 'streak-7',
    name: 'Week Long',
    description: '7-day streak',
    emoji: '📅',
    progress: 1,
    unlocked: true,
    detail: '7 / 7 days',
  },
  {
    id: 'streak-30',
    name: 'Iron Constitution',
    description: '30-day streak',
    emoji: '🛡️',
    progress: 0.4,
    unlocked: false,
    detail: '12 / 30 days',
  },
  {
    id: 'early-bird',
    name: 'Early Bird',
    description: '10 flushes between 5am and 8am UTC',
    emoji: '🌅',
    progress: 0.7,
    unlocked: false,
    detail: '7 / 10 flushes',
  },
  {
    id: 'thousand',
    name: 'Porcelain Legend',
    description: '1,000 flushes',
    emoji: '👑',
    progress: 0.062,
    unlocked: false,
    detail: '62 / 1,000 flushes',
  },
];

/** The grid as most profiles have it — some earned, most still to come. */
export const PartlyEarned = () => <AchievementGrid achievements={ACHIEVEMENTS} />;

/**
 * Every badge locked. This is the state that has to stay READABLE rather than
 * decorative: a locked badge's description and progress line are the only
 * place the app says what the badge wants.
 */
export const AllLocked = () => (
  <AchievementGrid
    achievements={[
      { ...ACHIEVEMENTS[0], unlocked: false, progress: 0, detail: '0 / 1 flushes' },
      { ...ACHIEVEMENTS[1], unlocked: false, progress: 0.04, detail: '4 / 100 flushes' },
      { ...ACHIEVEMENTS[2], unlocked: false, progress: 1 / 3, detail: '1 / 3 days' },
      { ...ACHIEVEMENTS[3], unlocked: false, progress: 0.008, detail: '4 / 500 flushes' },
      { ...ACHIEVEMENTS[4], unlocked: false, progress: 1 / 7, detail: '1 / 7 days' },
      { ...ACHIEVEMENTS[5], unlocked: false, progress: 1 / 30, detail: '1 / 30 days' },
      { ...ACHIEVEMENTS[6], unlocked: false, progress: 0.1, detail: '1 / 10 flushes' },
      { ...ACHIEVEMENTS[7], unlocked: false, progress: 0.004, detail: '4 / 1,000 flushes' },
    ]}
  />
);

/** Everything unlocked — the fully-earned wall. */
export const AllUnlocked = () => (
  <AchievementGrid
    achievements={ACHIEVEMENTS.map((a) => ({ ...a, unlocked: true, progress: 1 }))}
  />
);

export const Loading = () => <AchievementGrid achievements={[]} loading />;

/** Nothing to show yet — a profile with no flushes behind it. */
export const Empty = () => <AchievementGrid achievements={[]} />;
