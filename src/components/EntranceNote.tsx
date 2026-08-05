'use client';

import styles from './EntranceNote.module.css';
import type { UpdateNote } from '@/lib/entrance';

/**
 * The what's-new note, at reading size.
 *
 * Split out of Entrance so /admin can show the real thing rather than a
 * mock-up of it. A preview that is a second implementation is a preview of the
 * wrong page — this is the same markup and the same stylesheet, so what the
 * editor shows is what gets taped to the door.
 *
 * It draws what is written on the paper and nothing around it. The paper
 * itself, the scrim and the way in belong to whoever is presenting it, because
 * those differ: on the door it springs up off a slab that is about to rotate,
 * in /admin it just sits there, and on the feed it drops in over the page.
 *
 * The type comes from this component's own stylesheet rather than each
 * presenter's, which is the difference between one note and three drawings of
 * one — see EntranceNote.module.css.
 */
export default function EntranceNote({
  note,
  onClose,
  closeLabel = 'Got it',
}: {
  note: UpdateNote;
  onClose?: () => void;
  closeLabel?: string;
}) {
  /* The version rides in the heading rather than sitting above it as a label.
     An all-caps eyebrow with a version and a date in it is the house style of
     every changelog nobody reads. */
  const heading = note.version ? `${note.title} in ${note.version}` : note.title;

  return (
    <>
      <h2 className={styles.title}>{heading}</h2>
      <ul className={styles.items}>
        {note.items.map((item, index) => (
          <li key={`${item.lead}-${index}`} className={styles.item}>
            {item.lead && <b>{item.lead}</b>}
            {item.lead && item.body ? ' ' : ''}
            {item.body}
          </li>
        ))}
      </ul>
      {onClose && (
        <button
          type="button"
          className={styles.close}
          onClick={(event) => {
            event.stopPropagation();
            onClose();
          }}
        >
          {closeLabel}
        </button>
      )}
    </>
  );
}
