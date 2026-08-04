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
        {/* One paragraph, not three. The pieces are separate constants
            because other surfaces take only some of them (see lib/fundraiser),
            but /donate takes all three and they are four short sentences of a
            single argument — set apart they read as a stack of pronouncements
            with nothing between them. */}
        <p className={styles.lead}>
          {STATEMENT_LEAD} {STATEMENT_WHY} {ASK}
        </p>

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
        {/* The rating is dated in the copy on purpose. A grade is a claim
            about somebody else's organisation and it can move; "CharityWatch
            rated them A- in April 2025" stays true whatever they are rated
            next year, where a bare "CharityWatch rates them A-" quietly
            becomes a lie the day it changes. Same reason the fundraiser total
            carries an "Updated ..." when it is transcribed rather than live.

            Inline rather than in lib/fundraiser: that module holds what more
            than one surface says, and this is one sentence on one page, the
            same as the bathroom-bans link in the section above.

            Figures from charitywatch.org/charities/trevor-project: Top-Rated,
            grade A-, rating issued April 2025, 80% program percentage, on the
            fiscal year ended 31 July 2023. */}
        <p>
          They are a US 501(c)(3) nonprofit.{' '}
          <a
            href="https://www.charitywatch.org/charities/trevor-project"
            target="_blank"
            rel="noopener noreferrer"
          >
            CharityWatch
          </a>{' '}
          rated them A- in April 2025 and lists them as a top-rated charity,
          with 80 cents of every dollar they spend going to programs rather
          than to overhead. You can read about their work and their finances on{' '}
          <a href={ORG_URL} target="_blank" rel="noopener noreferrer">
            their own site
          </a>{' '}
          before giving them anything.
        </p>

        {/* The way back out, and on the last card rather than a card of their
            own: these are --sky-softer pills drawn to sit on --panel, and the
            page ground would leave them barely a shade off it. They outlived
            the "If you cannot give" section they used to close. */}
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
