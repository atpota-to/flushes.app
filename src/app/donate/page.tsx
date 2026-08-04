import type { Metadata } from 'next';
import Link from 'next/link';
import styles from './donate.module.css';
import FundraiserBar from '@/components/FundraiserBar';
import { siteOrigin } from '@/lib/site-url';
import {
  ASK,
  DONATE_URL,
  ORG_NAME,
  ORG_URL,
  STATEMENT_LEAD,
  STATEMENT_WHY,
} from '@/lib/fundraiser';

export const metadata: Metadata = {
  title: `Donate · Flushes`,
  description: `${STATEMENT_LEAD} ${ASK}`,
  openGraph: {
    title: `Donate · Flushes`,
    description: `${STATEMENT_LEAD} ${ASK}`,
    // Through siteOrigin, not hardcoded: the staging copy has to advertise its
    // own canonical URL or every unfurl from it points at production. See
    // lib/site-url.
    url: `${siteOrigin()}/donate`,
    siteName: 'Flushes',
    locale: 'en_US',
    type: 'website',
  },
};

/**
 * The one page in the app that asks for money, and the only one that links out
 * to where it is given.
 *
 * Everything else — the masthead bar, the footer, the About section, the line
 * after your first flush — points here rather than carrying its own outbound
 * link. That is what keeps the ask honest at one per surface, and it means the
 * fundraiser's URL is written down in exactly one place (lib/fundraiser) and
 * reached through exactly one page.
 *
 * A server component with no interactivity, so it prerenders. The register is
 * plain throughout: this is the one part of Flushes that is not doing a bit,
 * and the copy it prints is the shared copy from lib/fundraiser rather than a
 * fifth variation on it.
 */
export default function DonatePage() {
  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <h1 className={styles.title}>Donate</h1>
        <p className={styles.subtitle}>
          Flushes is raising money for {ORG_NAME}.
        </p>
      </div>

      {/* The statement, the bar and the button — the whole ask, above the
          fold, in the order somebody reads it. Everything below this point is
          for the reader who wants to know more before deciding, and none of it
          asks again. */}
      <section className={styles.appeal}>
        <p className={styles.lead}>{STATEMENT_LEAD}</p>
        <p className={styles.lead}>{STATEMENT_WHY}</p>
        <p className={styles.ask}>{ASK}</p>

        <a
          className={styles.donateButton}
          href={DONATE_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          Donate to {ORG_NAME}
        </a>

        {/* A line used to sit here telling donors that a Bluesky handle in the
            donation comment would name them in the Flushes feed, and a section
            below explained how that worked. Both are gone with the feature: the
            donation rows are switched off (see lib/donations), and a page that
            asks somebody to type something into another site's form for a
            benefit that no longer exists is simply lying to them. If a
            sanctioned source ever arrives, restoring this copy is part of
            restoring the feature rather than a follow-up. */}

        {/* No href: a page does not send you to itself, and the button above
            is this surface's one ask. */}
        <FundraiserBar />

        <p className={styles.note}>
          The money never touches Flushes. That link goes to {ORG_NAME}&rsquo;s own
          site, you give there, and they hold every dollar of it. Nothing about
          your donation is stored here, and Flushes takes no cut.
        </p>
      </section>

      <section className={styles.section}>
        <h2>What bathroom bills do</h2>
        <p>
          Bathroom bills are laws that dictate which public restroom a person is
          allowed to use, typically the one matching the sex on their birth
          certificate rather than the one matching who they are.{' '}
          <a
            href="https://www.mapresearch.org/equality-maps/nondiscrimination/bathroom_bans"
            target="_blank"
            rel="noopener noreferrer"
          >
            Twenty-one states
          </a>{' '}
          have one on the books. In four of them, using the wrong door is a
          criminal offense in some circumstances.
        </p>
        <p>
          Using a public toilet is something most people do without a thought.
          Under these laws it turns into a calculation about who is watching,
          whether you will be challenged, and what happens if you are. People
          avoid drinking water. They plan routes around buildings they know are
          safe. They hold it all day, which is a medical problem before it is
          anything else.
        </p>
        <p>
          Enforcement lands on anyone who does not look the way a stranger
          expects, which is why these laws reach past the people they name. That
          is the thing this site made a joke out of, and the reason the joke has
          a page like this attached to it.
        </p>
      </section>

      <section className={styles.section}>
        <h2>Why {ORG_NAME}</h2>
        <p>
          {ORG_NAME} runs free, confidential crisis support for LGBTQ young
          people by phone, by text and by chat, staffed by trained counselors at
          every hour of every day. Somebody picks up at three in the morning on
          a public holiday. That is the part donations pay for.
        </p>
        <p>
          They are a US 501(c)(3) nonprofit. You can read about their work and
          their finances on{' '}
          <a href={ORG_URL} target="_blank" rel="noopener noreferrer">
            their own site
          </a>{' '}
          before giving them anything.
        </p>
      </section>

      <section className={styles.section}>
        <h2>If you cannot give</h2>
        <p>
          Then do not. This is a website about flushing toilets and nobody owes
          it anything. Sharing the link, or knowing what a bathroom bill
          actually does the next time one comes up where you live, is worth more
          than a guilty five dollars.
        </p>
        <div className={styles.actionLinks}>
          <Link href="/" className={styles.actionLink}>
            Back to the feed
          </Link>
          <Link href="/about" className={styles.actionLink}>
            About Flushes
          </Link>
        </div>
      </section>
    </div>
  );
}
