import { ContributionGraph } from 'im-flushing';

// A fixed `today` keeps every cell reproducible — without it the graph's
// columns shift with the calendar and no two captures match.
const TODAY = new Date('2026-08-04T00:00:00.000Z');

const DAY = 86_400_000;
const iso = (d: number) => new Date(d).toISOString().slice(0, 10);

/**
 * A year of counts with a plausible rhythm rather than noise: a weekly cycle,
 * a slow upward drift, and a two-week gap in the spring. Deterministic — the
 * "randomness" is a hash of the day index, so the same graph renders forever.
 */
function year(scale = 1): { date: string; count: number }[] {
  const out: { date: string; count: number }[] = [];
  const end = TODAY.getTime();
  for (let i = 364; i >= 0; i--) {
    const t = end - i * DAY;
    const d = new Date(t);
    const dow = d.getUTCDay();
    // Deterministic per-day jitter in [0,1).
    const h = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
    const weekend = dow === 0 || dow === 6 ? 1.4 : 1;
    const drift = 0.5 + (364 - i) / 500;
    // A fortnight away from it, some time in April.
    const away = i > 110 && i < 124;
    const count = away ? 0 : Math.round(h * 4 * weekend * drift * scale);
    out.push({ date: iso(t), count });
  }
  return out;
}

/** A year of flushing — the graph as a busy profile has it. */
export const AYear = () => <ContributionGraph days={year()} today={TODAY} />;

/** A quieter profile, where most days are empty and the scale has to cope. */
export const Sparse = () => <ContributionGraph days={year(0.35)} today={TODAY} />;

/** A heavy one, pushing the top of the colour scale. */
export const Dense = () => <ContributionGraph days={year(3)} today={TODAY} />;

/** Only a few weeks of history — a new account. */
export const NewAccount = () => (
  <ContributionGraph days={year().slice(-38)} today={TODAY} />
);

export const Loading = () => <ContributionGraph days={[]} today={TODAY} loading />;

/** No flushes in the last year. */
export const Empty = () => <ContributionGraph days={[]} today={TODAY} />;
