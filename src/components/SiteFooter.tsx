import Link from 'next/link';
import styles from './SiteFooter.module.css';

/**
 * The bottom of every page. Two things and nothing else: who made this, and
 * the way to the fundraiser.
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

        <Link href="/donate" className={styles.donate}>
          Donate
        </Link>
      </div>
    </footer>
  );
}
