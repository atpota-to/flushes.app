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

        {/* One sentence, above the fold, because it is the only thing on this
            page a reader has to know BEFORE they follow the button — the
            comment box is on the charity's form, and there is no going back to
            it afterwards. The section further down explains the rest. */}
        <p className={styles.note}>
          Donations appear in the Flushes feed as &ldquo;Someone donated.&rdquo; If
          you want yours to say who you are, put your Bluesky handle in the
          donation comment.
        </p>

        {/* No href: a page does not send you to itself, and the button above
            is this surface's one ask. */}
        <FundraiserBar />

        <p className={styles.note}>
          The money never touches Flushes. That link goes to {ORG_NAME}&rsquo;s own
          site, you give there, and they hold every dollar of it. Nothing about
          your donation is stored here, and Flushes takes no cut.
        </p>
      </section>

      {/*
        The copy here is deliberately NOT in lib/fundraiser with the rest of the
        fundraiser's words. That module holds the strings that appear on several
        surfaces — the masthead, this page, /about, /stats, the line after your
        first flush — so that they cannot drift into five variations. This is
        instruction for one surface, read once, by somebody about to fill in a
        form on another website. Moving it there would make the file a copy deck
        rather than the shared-copy module it is.
      */}
      <section className={styles.section}>
        <h2>Donations in the feed</h2>
        <p>
          Recent donations show up in the main feed alongside the flushes, and by
          default a row reads &ldquo;Someone donated $25.&rdquo; Nothing else about
          you appears, because nothing else about you is read: Flushes takes the
          amount, the time and the comment, and never the name or the contact
          details attached to a donation. There is no donor list here to leak,
          because this site does not keep one.
        </p>
        <p>
          If you would rather be named, write your Bluesky handle into the
          donation comment — @you.bsky.social — and the row will say it was you
          and link to your profile. That is opt-in in the strict
          sense: the comment is public on {ORG_NAME}&rsquo;s own page, so a handle
          written there is something you chose to publish, not something this
          site went and found out.
        </p>
        <p>
          Two limits on that, both on purpose. Flushes cannot check that a handle
          belongs to whoever gave, so the row presents it as something the donor
          wrote rather than as something the site verified. And if you tick the
          anonymous box while donating, the handle is ignored — the box is the
          stronger signal, and of the two ways to get this wrong, being named
          when you asked not to be is the one that cannot be undone.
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
