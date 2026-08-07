import styles from './StatusChip.module.css';
import { STATUS_META, type StatusState } from '@/lib/userinput';

/**
 * What the board owner has said about a suggestion, in one pill.
 *
 * A server component with no state and no session: it renders a label from a
 * lookup table, and nothing about it changes between visitors.
 *
 * The four tones come from `STATUS_META` rather than from a colour prop, so the
 * decision about what "planned" looks like lives beside the decision about what
 * it is called. `open` is deliberately drawn as nothing at all — it is the
 * absence of an answer, and a chip reading "Open" on every unanswered row is a
 * column of noise that makes the rows with a real answer harder to find.
 */
export default function StatusChip({
  state,
  size = 'small',
}: {
  state: StatusState;
  /** 'large' is the permalink header's. */
  size?: 'small' | 'large';
}) {
  if (state === 'open') return null;

  const meta = STATUS_META[state];

  return (
    <span
      className={`${styles.chip} ${styles[meta.tone]} ${size === 'large' ? styles.large : ''}`}
    >
      {meta.label}
    </span>
  );
}
