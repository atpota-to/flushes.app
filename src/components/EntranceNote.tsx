'use client';

import styles from './Entrance.module.css';
import type { UpdateNote } from '@/lib/entrance';

/**
 * The what's-new note, at reading size.
 *
 * Split out of Entrance so /admin can show the real thing rather than a
 * mock-up of it. A preview that is a second implementation is a preview of the
 * wrong page — this is the same markup and the same stylesheet, so what the
 * editor shows is what gets taped to the door.
 *
 * It draws the card and nothing around it. Positioning, the scrim and the way
 * in belong to whoever is presenting it, because those differ: on the door it
 * springs up off a slab that is about to rotate, and in the admin panel it
 * just sits there.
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
      <h2>{heading}</h2>
      <ul>
        {note.items.map((item, index) => (
          <li key={`${item.lead}-${index}`}>
            {item.lead && <b>{item.lead}</b>}
            {item.lead && item.body ? ' ' : ''}
            {item.body}
          </li>
        ))}
      </ul>
      {onClose && (
        <button
          type="button"
          className={styles.noteClose}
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
