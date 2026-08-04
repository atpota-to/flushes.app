import { EmojiTrends } from 'im-flushing';

// pctChange is only meaningful when prevCount > 0 — the component recomputes
// delta from the two counts rather than trusting the field, so these are kept
// internally consistent.
const TRENDS = [
  { emoji: '🚽', count: 1840, prevCount: 1502, delta: 338, pctChange: 22.5 },
  { emoji: '🧻', count: 902, prevCount: 1104, delta: -202, pctChange: -18.3 },
  { emoji: '💩', count: 611, prevCount: 588, delta: 23, pctChange: 3.9 },
  { emoji: '😌', count: 430, prevCount: 210, delta: 220, pctChange: 104.8 },
  { emoji: '🧼', count: 288, prevCount: 291, delta: -3, pctChange: -1.0 },
  { emoji: '💦', count: 173, prevCount: 0, delta: 173, pctChange: null },
];

/** The board as /stats shows it — risers, fallers and a new entry. */
export const Moving = () => <EmojiTrends trends={TRENDS} />;

/** Cut to the top three, which is how a narrow column asks for it. */
export const TopThree = () => <EmojiTrends trends={TRENDS} limit={3} />;

/**
 * A brand-new emoji: `prevCount: 0` means there is no percentage to show, so
 * the row has to say something other than "∞%".
 */
export const NewEntriesOnly = () => (
  <EmojiTrends trends={TRENDS.filter((t) => t.prevCount === 0)} />
);

export const Loading = () => <EmojiTrends trends={[]} loading />;

/** Nothing has moved yet — fewer than 60 days of history. */
export const Empty = () => <EmojiTrends trends={[]} />;
