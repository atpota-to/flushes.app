'use client';

import styles from './admin.module.css';
import {
  describeGoalRows,
  emptyGoalRow,
  goalRowStatusText,
  type GoalRow,
} from '@/lib/past-goals';

/**
 * The past-goal list, as something to look at rather than a line of
 * comma-separated figures.
 *
 * This started as one text input holding "1000, 2500", which was enough to
 * publish a list and not enough to manage one: a comma typed inside a figure
 * silently split it in two, there was no way to tell which entry was wrong when
 * the whole field was rejected, and — the part that actually matters — nothing
 * on screen said what any of those numbers would DO.
 *
 * So every row says where it lands and whether the money is past it, which
 * turns the list from a value to be trusted into one that can be checked. All
 * of that reasoning is in lib/past-goals; this file is the shape of it.
 *
 * Nothing here writes. The rows are staged in the form around it and go out
 * with everything else in one putRecord, because the record is one object: a
 * per-row save would rewrite `raisedUsd`, `goalUsd` and `updatedAt` as a side
 * effect of deleting a figure, and `updatedAt` is printed on the site as when
 * the total was last read.
 */
interface PastGoalsFieldProps {
  rows: GoalRow[];
  onChange: (rows: GoalRow[]) => void;
  /** The goal being published, for placing each row on the track. */
  goalUsd: number | null;
  /** The total being published, for saying which rows are passed. */
  raisedUsd: number | null;
  disabled: boolean;
}

export default function PastGoalsField({
  rows,
  onChange,
  goalUsd,
  raisedUsd,
  disabled,
}: PastGoalsFieldProps) {
  const statuses = describeGoalRows(rows, goalUsd, raisedUsd);

  const setRow = (id: number, value: string) => {
    onChange(rows.map((row) => (row.id === id ? { ...row, value } : row)));
  };

  return (
    <div className={styles.block}>
      <span className={styles.fieldLabel}>Past goals</span>

      {rows.length === 0 ? (
        /* Not an empty box with a hint in it. A campaign whose goal has never
           moved has no past goals, and that is the ordinary state rather than
           something missing — so this says what would put one here instead of
           implying somebody forgot. */
        <p className={styles.muted}>
          None. Changing the goal above files the outgoing one here
          automatically.
        </p>
      ) : (
        <ul className={styles.goalList}>
          {rows.map((row, index) => {
            const status = statuses[index];
            const bad = status.kind === 'invalid' || status.kind === 'duplicate';

            return (
              <li key={row.id} className={styles.goalRow}>
                <div className={styles.goalWho}>
                  <input
                    className={styles.input}
                    type="text"
                    inputMode="numeric"
                    value={row.value}
                    onChange={(event) => setRow(row.id, event.target.value)}
                    /* Not "0", which the Raised box uses: zero is a real total
                       and not a real goal, so a greyed 0 sitting in an empty
                       row reads as a figure somebody could accept rather than
                       as an empty box. */
                    placeholder="Whole dollars"
                    disabled={disabled}
                    /* Numbered rather than named: the rows are identical boxes,
                       so "Past goal 2" is the only thing that tells a screen
                       reader which one it has landed in. */
                    aria-label={`Past goal ${index + 1} in US dollars`}
                    aria-invalid={bad}
                    /* The verdict is the box's own description rather than
                       loose text near it, so a screen reader gets "marked at
                       20% along the track, and passed" from the field instead
                       of a bare number with a sentence somewhere after it. */
                    aria-describedby={`past-goal-note-${row.id}`}
                  />
                  <span
                    id={`past-goal-note-${row.id}`}
                    className={bad ? styles.goalNoteBad : styles.goalNote}
                  >
                    {goalRowStatusText(status)}
                  </span>
                </div>

                {/* One press, no confirmation, unlike the donor list's. That
                    one writes immediately and withdraws a claim about a person;
                    this is staged until Publish and undone by typing the figure
                    back in. */}
                <button
                  type="button"
                  className={styles.remove}
                  onClick={() => onChange(rows.filter((other) => other.id !== row.id))}
                  disabled={disabled}
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* type="button", like every control in this component. The panel is a
          form whose submit publishes a record, and a bare <button> inside one
          submits it — so an unmarked Add would publish the record instead of
          adding a row. */}
      <button
        type="button"
        className={`${styles.secondary} ${styles.goalAdd}`}
        onClick={() => onChange([...rows, emptyGoalRow()])}
        disabled={disabled}
      >
        Add a past goal
      </button>
    </div>
  );
}
