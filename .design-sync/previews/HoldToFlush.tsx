import { HoldToFlush } from 'im-flushing';

// The bar fills while held and fires onComplete at the end. A screenshot
// catches it at rest, so the useful axis here is the states the caller puts
// it in rather than the gesture itself.

/** Resting — the control as the composer first shows it. */
export const Ready = () => <HoldToFlush onComplete={() => {}}>Hold to flush</HoldToFlush>;

/** The caller is writing the record; the button locks and says so. */
export const Busy = () => (
  <HoldToFlush onComplete={() => {}} busy busyLabel="Flushing…">
    Hold to flush
  </HoldToFlush>
);

/** Nothing to post yet — an empty composer, or a signed-out visitor. */
export const Disabled = () => (
  <HoldToFlush onComplete={() => {}} disabled>
    Hold to flush
  </HoldToFlush>
);

/** The label is children, so a caller can say something else entirely. */
export const CustomLabel = () => (
  <HoldToFlush onComplete={() => {}}>Hold to delete this flush</HoldToFlush>
);
