import styles from './DonorBadge.module.css';
import { DONOR_BADGE_LABEL, DONOR_BADGE_TITLE, DONOR_EMOJI } from '@/lib/donors';

/**
 * "Fundraiser donor", on a profile.
 *
 * The same fact the sticker on their flushes carries, said at length because
 * there is room for it here: a sticker in a feed has two words to work with, a
 * profile header has a line. Both read their copy out of lib/donors, so the two
 * cannot drift into saying slightly different things.
 *
 * It is a claim by one account about another, and every part of this is shaped
 * by that:
 *
 *  - The tooltip and the accessible name are the same sentence, and the
 *    sentence names Flushes. A badge that said only "donor" would read as a
 *    platform certifying something, and nothing here has certified anything —
 *    this app never learns who donated, so the record exists because the person
 *    said so and asked to be marked. See lib/donors.
 *  - The glyph is `aria-hidden` and the label is real text, so a screen reader
 *    gets the sentence rather than "purple heart".
 *  - It is not a link and not a button. There is nowhere for it to go: the
 *    record is in the site's repo and the fundraiser page is one tap away
 *    behind every donate control in the app, and turning a badge on somebody's
 *    profile into a fundraising link would make their page an ask.
 *
 * No `'use client'` on it, and no state or handlers inside it, so it renders
 * wherever its importer does — today that is the profile page, which is a
 * client component, and it would server-render unchanged if that ever stopped
 * being true.
 *
 * `className` is for the ground it lands on and nothing else. The face is
 * --panel and the ring is --halo, which is also --panel: on the blue page
 * ground that reads as a small white object resting on the header, and on a
 * white card it reads as nothing at all. The profile's tile passes a class that
 * re-fills it there. Shape, ink and copy stay this file's to decide.
 */
export default function DonorBadge({ className }: { className?: string }) {
  return (
    <p
      className={className ? `${styles.badge} ${className}` : styles.badge}
      title={DONOR_BADGE_TITLE}
    >
      <span aria-hidden="true" className={styles.emoji}>
        {DONOR_EMOJI}
      </span>
      <span aria-hidden="true">{DONOR_BADGE_LABEL}</span>
      <span className={styles.visuallyHidden}>{DONOR_BADGE_TITLE}</span>
    </p>
  );
}
