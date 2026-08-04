import { LiveOdometer } from 'im-flushing';

/** The masthead counter — the running total of every flush ever posted. */
export const Total = () => <LiveOdometer value={128_407} label="flushes and counting" />;

/** A small number, where the digit wheels have nowhere to hide. */
export const EarlyDays = () => <LiveOdometer value={42} label="flushes today" />;

/** Rolling past a place boundary is the case the wheels exist for. */
export const AboutToRoll = () => <LiveOdometer value={9_999} label="flushes this month" />;

/** No label — the readout alone, for a caller that has its own heading. */
export const Bare = () => <LiveOdometer value={128_407} />;

export const Loading = () => <LiveOdometer value={0} label="flushes and counting" loading />;
