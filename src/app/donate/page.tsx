import type { Metadata } from 'next';
import Link from 'next/link';
import styles from './donate.module.css';
import DonorThanks from '@/components/DonorThanks';
import FundraiserBar from '@/components/FundraiserBar';
import { DONOR_EMOJI, DONOR_WALL_HEADING, DONOR_WALL_LEAD } from '@/lib/donors';
import { siteOrigin } from '@/lib/site-url';
import {
  ADMIN_HANDLE,
  ASK,
  DONATE_URL,
  ORG_NAME,
  ORG_URL,
  STATEMENT_LEAD,
  STATEMENT_WHY,
  TRANS_FLAG,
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
          {/* Label and flag in one wrapper: .donateButton is inline-flex, so
              a bare text run and the flag span would be two flex items and the
              flag would sit beside the wrapped label rather than after it at
              320px. See TRANS_FLAG. */}
          <span>
            Donate to {ORG_NAME}{'\u00A0'}<span aria-hidden="true">{TRANS_FLAG}</span>
          </span>
        </a>

        {/* No href: a page does not send you to itself, and the button above
            is this surface's one ask. `donorsHref` still puts the short donor
            row at the foot of the bar, pointing down the page at the full list
            rather than out to the fundraiser. */}
        <FundraiserBar donorsHref="#donors" width="full" />

        {/* How to end up in the row just above this line.
         *
         * A version of this used to sit above the button, telling donors that a
         * handle in the donation comment would name them in the feed, and it
         * was deleted along with the donation rows — a page that asks somebody
         * to type something into another site's form for a benefit that no
         * longer exists is lying to them. The benefit exists again, by a
         * different route: nothing is read off the fundraiser's platform, a
         * person tells us, and the site's own account writes a record. So the
         * instruction comes back, pointed at what actually happens.
         *
         * Two ways in, and the DM is not a fallback: the comment is public on a
         * page anybody can read, and somebody may want the badge without
         * publishing their handle beside their donation.
         *
         * Inline rather than in lib/donors, on the same rule as the
         * CharityWatch sentence below: that module holds what more than one
         * surface says, and this is one sentence on one page. */}
        <p className={styles.flairNote}>
          Want the {DONOR_EMOJI} donor badge? Put your Bluesky handle in the
          donation comment, or send{' '}
          <a
            href={`https://bsky.app/profile/${ADMIN_HANDLE}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            @{ADMIN_HANDLE}
          </a>{' '}
          a DM, and we&rsquo;ll add it to your profile and your flushes.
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
      </section>

      {/* Two paragraphs used to sit in the section above, describing what a
          bathroom ban is like to live under: avoiding water, planning routes,
          holding it all day. They were true and they were ours, written from
          nothing, and this card replaces them with people who counted.

          The attribution is a numbered marker on each row against a list at
          the foot of the card, which is how a citation is normally done and
          costs a character per fact. It replaced a paragraph introducing the
          sources in prose: that paragraph spent four lines saying what these
          two lines say, on a card whose whole job is to be quick.

          Every figure was checked against the source, not against a summary of
          it:

            None, 11% v 7%, 55% / 32% / 8% — Herman JL, Flores AR, Redfield E,
              "Safety and Privacy in Public Restrooms and Other Gendered
              Facilities", Williams Institute, UCLA School of Law, February
              2025.
            58% / aOR 1.66 — Price-Feeney M, Green AE, Dorison SH, "Impact of
              Bathroom Discrimination on Mental Health Among Transgender and
              Nonbinary Youth", J Adolesc Health 2021;68(6):1142-1147,
              doi:10.1016/j.jadohealth.2020.11.001. Online first November 2020,
              which is why The Trevor Project cites it as a 2020 study; 2021 is
              the issue of record and the year printed here.
            8% v 13% — The Trevor Project, 2025 U.S. National Survey on the
              Mental Health of LGBTQ+ Young People, published May 2026,
              n > 16,000, ages 13-24.

          Three of the Williams Institute figures need care:

          55% is that brief's number for "not using the restroom when they
          needed to go", from the 2015 U.S. Transgender Survey. The figure
          usually quoted from that survey is 59%, which is a different question
          — avoiding a public restroom out of fear of confrontation. This page
          cites the brief, so it prints the brief's measure. Do not "correct"
          it to 59 against a headline somewhere.

          11% is the brief's own Data Points rounding; its running text says
          "nearly 11%". Rounded, it is the number the Institute publishes
          itself, and the 7% beside it is the whole point of the pair. Its
          denominator is not all transgender men — it is transgender men living
          full time as men who regularly used women's restrooms in the last
          year, against those who regularly used men's. The row says "who
          regularly used" for that reason and the clause is not padding: read
          as a share of all transgender men it is a different and much bigger
          claim than the one the Institute made.

          Both USTS figures are self-selected survey samples rather than
          probability samples, which is why the rows say "surveyed" and name no
          population. The percentages describe respondents.

          "None" is a claim of absence and is stated as what the studies found
          rather than as a fact about the world: two studies looked and neither
          found anything, which is what the brief says and all it says.

          The 1.66 is stated as odds against the odds of the group who were not
          discriminated against, and never as "1.66 times as likely" or "66%
          more likely": an adjusted odds ratio is not a risk ratio, and both of
          those phrasings claim something the study did not measure. The Trevor
          Project's own press copy says "more than 1.5 times the odds" for this
          same number.

          Two figures that used to be here have gone, both about anti-LGBTQ+
          policy and pronoun respect rather than about bathrooms: 90% stress or
          anxiety, and 7% v 18% on pronouns at home. They were strong and they
          were off-subject on a card attached to a page about bathroom bills. */}
      <section className={styles.section}>
        <h2>Quick facts</h2>

        {/* role="list" because list-style: none strips list semantics in
            Safari, and four counted figures are exactly the thing a screen
            reader should announce as a list of four.

            The row text is a plain <p>, deliberately unclassed: `.section p`
            (0,1,1) outranks any single class on it anyway, which is the trap
            documented on `.section a:not(.actionLink)`, and what it applies is
            what these rows want — body copy, at the measure the prose above
            them uses.

            The markers are bare <sup>s and not links. A superscript digit is
            about 8px by 11px, well under the 24px minimum target size, and
            padding it out to a tappable box to save somebody a two-inch scroll
            inside the same card is a bad trade. The numbering pairs them with
            the <ol> below, which is how it works on paper.

            Each marker opens on the same source line as the word it follows.
            JSX joins two lines of text with a space, so a <sup> on its own
            line floats a word-space clear of its full stop and reads as a
            typo. Do not "fix" the ragged line ends by wrapping them, and do
            not park a comment between the two halves of the sentence either:
            an expression container between text nodes drops the space instead
            of preserving it, which welds the words together. */}
        <ul className={styles.facts} role="list">
          {/* First, because it is the one that answers the reason these laws
              are given for. The row breaks the "FIGURE of X" pattern the other
              four keep, which is deliberate: a finding of nothing is a
              different kind of fact and reads as one.

              How the two studies were run used to be spelled out here — the
              matched Massachusetts towns, the criminal incident reports, the
              national victimization data. It was the longest row on the card
              by a distance, and the method is the first thing in the brief the
              citation already points at. A quick fact that needs six lines is
              not one. */}
          <li className={styles.fact}>
            <span className={styles.factFigure}>None</span>
            <p>
              Two studies looked for evidence that letting transgender people
              use the bathroom matching their gender identity makes anyone else
              less safe. Neither found
              any.<sup className={styles.cite}>1</sup>
            </p>
          </li>
          <li className={styles.fact}>
            <span className={styles.factFigure}>11%</span>
            <p>
              of transgender men who regularly used women&rsquo;s restrooms,
              which is the door a bathroom bill sends them to, were verbally
              harassed in one. Among the transgender men who used men&rsquo;s
              restrooms instead, it was
              7%.<sup className={styles.cite}>1</sup>
            </p>
          </li>
          <li className={styles.fact}>
            <span className={styles.factFigure}>55%</span>
            <p>
              of transgender adults surveyed did not use a restroom when they
              needed to go. 32% avoided eating and drinking so they would not
              have to, and 8% got a urinary tract or kidney problem out of
              it.<sup className={styles.cite}>1</sup>
            </p>
          </li>
          <li className={styles.fact}>
            <span className={styles.factFigure}>58%</span>
            <p>
              of transgender and nonbinary young people had been prevented or
              discouraged from using a bathroom that matched their gender
              identity. Their odds of a suicide attempt in the past year were
              1.66 times those of the young people who had not been, after
              adjusting for the other discrimination they
              reported.<sup className={styles.cite}>2</sup>
            </p>
          </li>
          <li className={styles.fact}>
            <span className={styles.factFigure}>8%</span>
            <p>
              of transgender and nonbinary young people with a gender-neutral
              bathroom at school had attempted suicide in the past year. Of
              those without one,
              13%.<sup className={styles.cite}>3</sup>
            </p>
          </li>
        </ul>

        {/* aria-label rather than a visible "Sources" heading: a list is
            nameable by the author, so a screen reader announces what this is
            without the page spending a line saying it.

            Ordered by first use above, which is what puts the Williams
            Institute at 1 and moved the other two down. If a fact is ever
            reordered, the markers and this list have to be renumbered
            together, because <ol> counts and does not read. */}
        <ol className={styles.sources} aria-label="Sources">
          <li>
            Herman, Flores and Redfield,{' '}
            <a
              href="https://williamsinstitute.law.ucla.edu/publications/safety-in-restrooms-and-facilites/"
              target="_blank"
              rel="noopener noreferrer"
            >
              Safety and Privacy in Public Restrooms and Other Gendered
              Facilities
            </a>
            , Williams Institute at UCLA School of Law, 2025.
          </li>
          <li>
            Price-Feeney, Green and Dorison,{' '}
            <a
              href="https://doi.org/10.1016/j.jadohealth.2020.11.001"
              target="_blank"
              rel="noopener noreferrer"
            >
              Journal of Adolescent Health
            </a>
            , 2021.
          </li>
          <li>
            {ORG_NAME},{' '}
            <a
              href="https://www.thetrevorproject.org/survey-2025/"
              target="_blank"
              rel="noopener noreferrer"
            >
              2025 national survey
            </a>{' '}
            of more than 16,000 LGBTQ+ young people aged 13 to 24.
          </li>
        </ol>

      </section>

      {/* Everybody the site has a donor record for, in full.
       *
       * Here rather than at the foot of the page: the two cards below it are
       * about who the money reaches and how to check them out, which is what
       * somebody still deciding reads, and a thank-you at the very bottom would
       * sit under the way out. The id is what the two capped rows link to. */}
      <section className={styles.section} id="donors">
        <h2>{DONOR_WALL_HEADING}</h2>
        <p>{DONOR_WALL_LEAD}</p>
        <DonorThanks />
      </section>

      <section className={styles.section}>
        <h2>Why {ORG_NAME}</h2>
        <p>
          {ORG_NAME} runs free, confidential crisis support for LGBTQ young
          people by phone, by text and by chat, staffed by trained counselors at
          every hour of every day. Somebody picks up at three in the morning on
          a public holiday.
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
