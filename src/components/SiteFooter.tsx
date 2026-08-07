import Link from 'next/link';
import styles from './SiteFooter.module.css';
import { TRANS_FLAG } from '@/lib/fundraiser';

/**
 * The bottom of every page. Who made this, the way to say something about it,
 * and the way to the fundraiser.
 *
 * It is the app's only persistent surface for the ask. That is a deliberate
 * choice over putting a Donate item in the navigation bar — the nav is how you
 * get around a site you are using, and a fundraiser is not a destination
 * anybody is trying to reach mid-scroll. Down here it is available from every
 * page, findable by anyone looking for it, and in nobody's way.
 *
 * One ask, no second line of copy, no repeat of the statement. The statement
 * lives on /donate; this is a signpost to it.
 *
 * This used to say "two things and nothing else", and Feedback is the third.
 * It is here rather than in the nav for the same reason the ask is: the nav's
 * four destinations are a clean two-by-two in the phone panel, and a fifth
 * would break that for something nobody navigates to mid-scroll either. It is
 * also where people look for it — a feedback link in a footer is a convention
 * rather than an idea — and it does not compete with the ask, because it is
 * not one. It is drawn quieter than the donate pill for the same reason: two
 * pills side by side read as a choice between two equal things.
 *
 * A server component, rendered inside the root layout below <main>. It carries
 * no session state and nothing it prints changes between visitors, so there is
 * nothing here worth shipping to the client.
 */
export default function SiteFooter() {
  return (
    <footer className={styles.footer}>
      <div className={styles.inner}>
        <p className={styles.credit}>
          Created by{' '}
          <a href="https://atpota.to" target="_blank" rel="noopener noreferrer">
            atpota.to
          </a>{' '}
          and{' '}
          <a href="https://dame.is" target="_blank" rel="noopener noreferrer">
            dame.is
          </a>
        </p>

        <div className={styles.links}>
          <Link href="/feedback" className={styles.feedback}>
            Feedback
          </Link>

          {/* The bare "Donate" that ASK_CTA argues against everywhere else, and
              it survives here because the footer is chrome rather than a pitch:
              the label is doing the work of a signpost, and a signpost naming
              the charity on every page of a site about toilets would be the ask
              made permanent. The flag is what says who it is for without
              spending the words. aria-hidden, so this is announced as "Donate"
              and not "Donate, transgender flag". */}
          <Link href="/donate" className={styles.donate}>
            <span>
              Donate{'\u00A0'}<span aria-hidden="true">{TRANS_FLAG}</span>
            </span>
          </Link>
        </div>
      </div>
    </footer>
  );
}
