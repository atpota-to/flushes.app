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

          Every figure here was checked against the source, not against a
          summary of it:

            58% / aOR 1.66 — Price-Feeney M, Green AE, Dorison SH, "Impact of
              Bathroom Discrimination on Mental Health Among Transgender and
              Nonbinary Youth", J Adolesc Health 2021;68(6):1142-1147,
              doi:10.1016/j.jadohealth.2020.11.001. Online first November 2020,
              which is why The Trevor Project cites it as a 2020 study; 2021 is
              the issue of record and the year printed here.
            90% / 94%, 8% v 13%, 7% v 18% — The Trevor Project, 2025 U.S.
              National Survey on the Mental Health of LGBTQ+ Young People,
              published May 2026, n > 16,000, ages 13-24.

          The 1.66 is stated as odds against the odds of the group who were not
          discriminated against, and never as "1.66 times as likely" or "66%
          more likely": an adjusted odds ratio is not a risk ratio, and both of
          those phrasings claim something the study did not measure. The Trevor
          Project's own press copy says "more than 1.5 times the odds" for this
          same number. */}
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
          <li className={styles.fact}>
            <span className={styles.factFigure}>58%</span>
            <p>
              of transgender and nonbinary young people had been prevented or
              discouraged from using a bathroom that matched their gender
              identity. Their odds of a suicide attempt in the past year were
              1.66 times those of the young people who had not been, after
              adjusting for the other discrimination they
              reported.<sup className={styles.cite}>1</sup>
            </p>
          </li>
          <li className={styles.fact}>
            <span className={styles.factFigure}>90%</span>
            <p>
              of LGBTQ+ young people said recent anti-LGBTQ+ laws, policies and
              debates had caused them stress or anxiety. Among transgender and
              nonbinary young people it was
              94%.<sup className={styles.cite}>2</sup>
            </p>
          </li>
          <li className={styles.fact}>
            <span className={styles.factFigure}>8%</span>
            <p>
              of transgender and nonbinary young people with a gender-neutral
              bathroom at school had attempted suicide in the past year. Of
              those without one,
              13%.<sup className={styles.cite}>2</sup>
            </p>
          </li>
          <li className={styles.fact}>
            <span className={styles.factFigure}>7%</span>
            <p>
              of transgender and nonbinary young people whose whole household
              respected their pronouns had attempted suicide in the past year.
              Where nobody in the household did,
              18%.<sup className={styles.cite}>2</sup>
            </p>
          </li>
        </ul>

        {/* aria-label rather than a visible "Sources" heading: a list is
            nameable by the author, so a screen reader announces what this is
            without the page spending a line saying it. */}
        <ol className={styles.sources} aria-label="Sources">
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
