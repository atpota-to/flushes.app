import type { Metadata } from 'next';
import { siteOrigin } from '@/lib/site-url';
import styles from './about.module.css';
import Link from 'next/link';
import DonorThanks from '@/components/DonorThanks';
import FlushTicker from '@/components/FlushTicker';
import { DONOR_WALL_HEADING, DONOR_WALL_LEAD } from '@/lib/donors';
import { ORG_NAME, STATEMENT_LEAD, STATEMENT_WHY } from '@/lib/fundraiser';

const TITLE = 'About · Flushes';
const DESCRIPTION =
  'What Flushes is, why every record lives in your own Atmosphere account rather than in a database this site owns, and who it raises money for.';

/*
 * Its own metadata, because without any this page inherited the root layout's
 * title, description AND `og:url` — so pasting the address into Bluesky or
 * Slack unfurled as a link to the home page.
 */
export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    siteName: 'Flushes',
    url: `${siteOrigin()}/about`,
  },
};

export default function AboutPage() {
  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <h1 className={styles.title}>About Flushes</h1>
        <p className={styles.subtitle}>The Internet&rsquo;s Bathroom.</p>
        {/* The one client island on an otherwise server-rendered page, and the
            only thing here that is not a fact somebody typed. Inside .header
            rather than after it, so it inherits the centring and the desktop
            column-span instead of needing its own of each. */}
        <div className={styles.ticker}>
          <FlushTicker />
        </div>
      </div>

      {/* The credit chip from the home masthead. It is a colophon, and a
          colophon belongs on the page people open to find out who made the
          thing — not between the tagline and the feed. */}
      <p className={styles.creditLine}>
        Made by{' '}
        <a href="https://bsky.app/profile/dame.is" target="_blank" rel="noopener noreferrer">
          @dame.is
        </a>{' '}
        and{' '}
        <a href="https://bsky.app/profile/atpota.to" target="_blank" rel="noopener noreferrer">
          @atpota.to
        </a>
      </p>

      {/* First card on the page, and the only one written for somebody who has
          not used the site yet. Everything below it assumes you know what a
          flush is; this says so, and spends its middle paragraph on the one
          word the rest of the app uses without introduction. The Atmosphere
          shows up as a page title on /login, so a newcomer meets it at the
          moment they are least able to look it up. */}
      <div className={styles.section}>
        <h2>What Flushes is</h2>
        <p>
          A social network with one status update: you&rsquo;re in the bathroom.
          Pick an emoji, finish the sentence that starts &ldquo;is&hellip;&rdquo;,
          and hold the flush button. You get 59 characters, counting the
          &ldquo;is&rdquo;. Your line lands in the feed beside everyone else who
          is in there right now.
        </p>
        <p>
          Signing in uses your Bluesky account, which turns out not to be a
          Bluesky account. Your handle, your followers and your posts live in an
          account on the{' '}
          <a href="https://atproto.com" target="_blank" rel="noopener noreferrer">AT Protocol</a>,
          the open network Bluesky is built on. Bluesky is one app reading that
          account. Flushes is another. That whole set of apps is called the
          Atmosphere.
        </p>
        <p>
          None of it leaves you with a Flushes account. There is nothing to sign
          up for and nothing to close, and a flush lands in the account you
          already had before you got here.
        </p>
      </div>

      <div className={styles.section}>
        <h2>How Flushes started</h2>
        <p>
          It was built in a weekend, as a bit. The bit kept going, and the people who kept it going call themselves flushers. <a href="https://dame.is/blog/creating-a-decentralized-bathroom-at-protocol" target="_blank" rel="noopener noreferrer">Creating a Decentralized Bathroom</a>, on @dame.is&rsquo;s blog, is the write-up of why.
        </p>
      </div>

      {/* Directly after the history, which is where it belongs: that section
          explains that this started as a bit, and this one is the part that
          isn't. Same shared copy as /donate and the home masthead, cut to two
          sentences and one link — the full statement is one click away and
          this page does not need to repeat it. */}
      <div className={styles.section}>
        <h2>Why we&rsquo;re raising money</h2>
        <p>
          {STATEMENT_LEAD} {STATEMENT_WHY}
        </p>
        {/* The description is The Trevor Project's own, minus one word. They
            call themselves "the leading suicide prevention and crisis
            intervention nonprofit organization for LGBTQ+ young people";
            "leading" is a claim about themselves and this page states it as
            fact, so it does not carry it. What is left is what they do, which
            is the part somebody reading this needs.

            It replaced "and handles none of it itself". That was the money
            disclosure, and /donate is one tap away and says the same thing
            better. Somebody who has just been told what a bathroom bill does
            needs to know who the money reaches before they need to know the
            accounting. */}
        <p>
          Flushes is raising money for {ORG_NAME}, a suicide prevention and
          crisis intervention nonprofit for LGBTQ+ young people.{' '}
          <Link href="/donate">Read more</Link>.
        </p>
      </div>

      {/* Directly after the reason for the fundraiser, which is the only place
          it means anything: a list of names on a page about a bathroom app is
          a list of names, and a list of names under the paragraph explaining
          what the money is for is a list of people who did something about it.
          No capped row and no "+N more" here — /about has no ask on it at all,
          so the only thing to show is everybody. */}
      <div className={styles.section}>
        <h2>{DONOR_WALL_HEADING}</h2>
        <p>{DONOR_WALL_LEAD}</p>
        <DonorThanks />
      </div>

      <div className={styles.section}>
        <h2>Press</h2>
        <p>
          Mike Masnick &amp; Bluesky CEO Jay Graber mentioned Flushes at SXSW 2025.
        </p>
        <ul className={styles.pressList}>
          <li>
            <a href="https://mashable.com/article/bluesky-jay-graber-keynote-session-sxsw-2025" target="_blank" rel="noopener noreferrer">Mashable: Mentioned in Bluesky&rsquo;s SXSW 2025 keynote session</a>
          </li>
        </ul>
        <div className={styles.videoContainer}>
          <iframe 
            width="560" 
            height="315" 
            src="https://www.youtube.com/embed/jjRCoDDqkfk?si=-_lgmX4CC5eMz8wt&amp;controls=0" 
            title="YouTube video player" 
            frameBorder="0" 
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" 
            referrerPolicy="strict-origin-when-cross-origin" 
            allowFullScreen
          ></iframe>
        </div>
      </div>

      <div className={styles.section}>
        <h2>Where your flushes live</h2>
        <p>
          A flush is a record of type im.flushing.right.now, a custom lexicon on
          the AT Protocol. Posting one writes three fields:
        </p>
        <ul className={styles.featureList}>
          <li>A line of text (always starting with &ldquo;is&hellip;&rdquo;)</li>
          <li>A bathroom-related emoji</li>
          <li>A timestamp</li>
        </ul>
        <p>
          The record is written to your own Atmosphere account, the same place
          your Bluesky posts sit, and not to a database here. Flushes reads
          it; you own it. Delete one whenever you like with a record browser like{' '}
          <a href="https://aturi.to" target="_blank" rel="noopener noreferrer">Aturi</a>,
          and it stops appearing here too.
        </p>
      </div>

      <div className={styles.section}>
        <h2>Who makes it</h2>
        <p>
          <a href="https://bsky.app/profile/dame.is" target="_blank" rel="noopener noreferrer">Dame</a> created
          the first version to find out what a custom record type on the AT
          Protocol could do. <a href="https://atpota.to/" target="_blank" rel="noopener noreferrer">atpotato</a> runs
          it now, and it has grown reactions, replies, profiles and a fundraiser
          since.
        </p>
      </div>

      <div className={styles.section}>
        <h2>Bugs and ideas</h2>
        <p>
          <Link href="/feedback">The feedback board</Link> takes both. A suggestion there is a
          record in your own repository, other people can vote it up, and the answer it gets
          back is a record too: planned, being built, shipped, not doing this.
        </p>
        <p>
          The board runs on{' '}
          <a href="https://userinput.app" target="_blank" rel="noopener noreferrer">
            userinput.app
          </a>
          &rsquo;s lexicon rather than one of ours, so anything filed on either site appears on
          both with the same votes and replies. If you would rather not use it, reply or DM to{' '}
          <a href="https://bsky.app/profile/flushes.app" target="_blank" rel="noopener noreferrer">@flushes.app</a> on Bluesky.
        </p>
        <div className={styles.actionLinks}>
          {/* The board first, then the code: they are the two places this
              section is actually about, and the three after them are the
              page's way onward. The code link is an <a> rather than a <Link>
              because it leaves the site, and .actionLink is exactly the class
              `.section a:not(.actionLink)` is written to step aside for. */}
          <Link href="/feedback" className={styles.actionLink}>Feedback board</Link>
          <a
            href="https://tangled.org/atpota.to/flushes.app"
            target="_blank"
            rel="noopener noreferrer"
            className={styles.actionLink}
          >
            Code
          </a>
          <Link href="/shortcut" className={styles.actionLink}>Get the shortcut</Link>
          <Link href="/stats" className={styles.actionLink}>Flush stats</Link>
          <Link href="/" className={styles.actionLink}>Back to the feed</Link>
        </div>
      </div>
    </div>
  );
}