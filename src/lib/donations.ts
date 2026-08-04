/**
 * Donations as feed items. TURNED OFF — see DONATIONS_ENABLED below.
 *
 * The fundraiser bar says how much has been raised in total. This says that
 * somebody just gave — one row in the feed, next to the flushes, because a
 * running total moving from $40 to $65 is a number changing and a person
 * deciding to give $25 is an event.
 *
 * Nothing here is money and nothing here is a ledger, exactly as in
 * lib/fundraiser: these are transcriptions of donations the charity holds.
 *
 * ==========================================================================
 * What this module will not carry
 * ==========================================================================
 *
 * A donor list on a fundraising platform answers with considerably more about a
 * donor than this app has any business holding — including fields that identify
 * a person directly, by name and by contact details. That is true of the
 * documented, authenticated API as much as of the endpoint this feature used to
 * read, so the boundary below matters again the moment a sanctioned source
 * appears. Flushes stores no personal data about anybody who donates.
 *
 * So `projectDonation` below is an allowlist, and it is the boundary. It names
 * the five fields this app is willing to know and it builds a new object out of
 * them; it never spreads the upstream row, never keeps a reference to it, and
 * nothing downstream of it — no cache, no log line, no response body — has ever
 * seen the rest. That ordering is the whole design: the projection happens in
 * the same expression that reads the response, so there is no window in which a
 * fuller object exists somewhere it could be logged by accident.
 *
 * Two consequences worth stating, because they look like missing features:
 *
 *   - A row never shows a donor's name, not even when the upstream row has one
 *     and the donation was not marked anonymous. "Someone donated $25" is the
 *     only form. The single exception is a handle the donor typed themselves —
 *     see below — which is a thing they chose to publish, not a thing we looked
 *     up about them.
 *   - There is no way to ask this module who donated. It cannot answer, because
 *     it never knew.
 *
 * ==========================================================================
 * Handles, and why they are a claim
 * ==========================================================================
 *
 * While this was on, /donate asked donors to put their handle in the donation
 * comment if they wanted to be named. The comment is public on the charity's own
 * page, so a handle written there is published by the person it belongs to,
 * which is the only consent story this app is willing to rely on. That is the
 * part worth keeping if a sanctioned source ever arrives, and it is why the
 * extraction below survives the feature being switched off.
 *
 * `extractHandle` finds it and the caller resolves it, so a handle that reaches
 * a reader is at least a real account. What that does NOT establish is that the
 * donor owns it: anybody can type anybody's handle into a comment box. So it is
 * rendered as something the donor said rather than something Flushes checked,
 * and the row's accessible name says so in words. Requiring proof would mean
 * either a signed-in claim flow or a token in the comment, and neither is worth
 * it for an attribution whose worst-case abuse is being falsely credited with a
 * donation to a suicide-prevention charity.
 *
 * A donation marked anonymous gets no handle even if one is written in the
 * comment — see `projectDonation`.
 */

/* ==========================================================================
   Why this is switched off
   ==========================================================================

   The donation rows shipped reading a donor list off the fundraiser's platform,
   on the same reasoning as the running total in lib/fundraiser: an endpoint the
   charity's own public page calls, used the way that page uses it.

   That reasoning turned out to be wrong, and the vendor's own API documentation
   is what settles it. The endpoint behind those rows is documented at
   developers.gofundme.com/pro/docs as requiring OAuth2 and as "Only accessible
   to admins". It is reachable without credentials only because the white-label
   donation domain proxies it unauthenticated, and in that state it hands out
   donor names and email addresses to anyone who asks. Its sibling, documented
   the same way, returns donor email addresses in bulk.

   So this was never a public endpoint being used politely. It was an
   access-control failure on somebody else's server, and the fact that this app
   threw the personal fields away on arrival does not change what the request
   itself was. Reading it every five minutes while asking the vendor to fix it
   is not a position worth defending, and "we only kept the harmless fields" is
   not consent from the donors whose records were in the response.

   It has been reported to GoFundMe and to The Trevor Project. Nothing in this
   app calls it now: the route that made the request is deleted, not disabled.

   ==========================================================================
   What is still here, and what it would take to turn it back on
   ==========================================================================

   Everything except the request. The parsing, the allowlist projection, the
   handle extraction, the comment tidying, the row component, the feed merge and
   the tests are all intact and all still exercised by `donations.test.ts`,
   because none of that was the problem and rebuilding it later would be waste.

   The flag below is the switch. Flipping it to `true` on its own does nothing
   useful: the fetch target is gone with the route, so `useJsonQuery` in the feed
   would ask for a URL that answers 404 and the merge would run on an empty list.
   Turning this feature back on means all three of:

     1. A source that is meant to be read by us. Either GoFundMe ships a genuine
        public donations endpoint, or The Trevor Project issues OAuth credentials
        for their own campaign under the documented API, whose base URL is
        https://pro.gofundme.com/api/2.0 and whose token endpoint refuses
        unauthenticated callers.
     2. A route to hold the credential, if it is the OAuth path. It has to be
        server-side: a token in the browser is a token published. The projection
        in `projectDonation` stays the boundary either way, because an
        authenticated read returns the same personal fields and this app still
        has no business keeping them.
     3. The /donate copy restored. It used to tell donors that a handle in the
        donation comment would name them in the feed. That was removed when the
        feature was, because a site that asks for something it no longer uses is
        lying to the person filling in the form. Restoring the ask is part of
        restoring the feature, not a follow-up.

   Deliberately NOT recorded here: the URL that used to be read. There is no
   reason for this repository to carry a working request against an endpoint
   that is leaking other people's email addresses, and the reasoning above is
   what a future reader needs, not the path.
   ========================================================================== */

/**
 * Whether the feed shows donation rows.
 *
 * Annotated `boolean` rather than inferred, for the reason FUNDRAISER_URL in
 * lib/fundraiser is annotated `string | null`: inferred, TypeScript narrows this
 * to the literal `false` and starts reporting the enabled branch in the feed as
 * unreachable, which would mean deleting the plumbing this flag exists to keep.
 */
export const DONATIONS_ENABLED: boolean = false;

/**
 * How many donation rows the feed will ever hold at once.
 *
 * Ten. The feed's first page is twenty flushes, and a fundraiser having a good
 * day should not be able to push them off the screen — the point of these rows
 * is that a donation appears among the flushes, not that the feed becomes a
 * donation list. `parseDonations` enforces it on the way in, so it holds however
 * many rows a future source hands over.
 */
export const MAX_DONATIONS = 10;

/** The longest donation comment a row will print before ellipsizing. */
const MAX_COMMENT_CHARS = 100;

/**
 * One donation, as the feed renders it. Every field here is either a number,
 * a timestamp, or text the donor wrote for publication.
 */
export interface Donation {
  /**
   * The upstream donation id, as a string.
   *
   * The row key, and the reason polling is idempotent: the same donation read
   * twice is the same id twice, so React updates a row in place rather than
   * mounting a second one that looks identical. A string rather than the number
   * it arrives as, because it is an identifier and nothing ever does arithmetic
   * on it.
   */
  id: string;
  /** Whole US dollars. */
  amountUsd: number;
  /** When the donation was made, ISO 8601, from the charity's own clock. */
  createdAt: string;
  /**
   * What the donor wrote, moderated and trimmed, or null when there was
   * nothing to print. The handle token is removed — it is rendered separately —
   * so a comment reading only "@dame.is" leaves nothing behind and comes
   * through as null.
   */
  comment: string | null;
  /**
   * The handle the donor wrote in their comment, without the leading `@`, or
   * null. Unverified as to ownership; see the note at the top of this file.
   */
  handle: string | null;
}

/**
 * A money figure off the wire, as whole dollars, or null.
 *
 * The upstream sends donation amounts as decimal strings ("50.00") and the
 * page total as a number, so both are accepted — the same inconsistency
 * lib/fundraiser documents for `total_raised` and `raw_goal`.
 *
 * Rounded DOWN, for the reason the total is: of the two ways to be wrong by
 * under a dollar, never claiming more than was actually given is the only one
 * worth having. Which leaves a sub-dollar gift flooring to zero — see the
 * caller, which drops those rather than printing "Someone donated $0".
 */
function toWholeDollars(value: unknown): number | null {
  const amount =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : NaN;
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.floor(amount);
}

/**
 * An `@handle` in free text.
 *
 * The `@` is required. Without it this matches any domain that happens to be
 * in a comment — "thetrevorproject.org", the tail of a URL, the host half of
 * an email address — and the leading boundary group is what stops
 * `someone@example.com` from reading as a handle claim of `@example.com`.
 *
 * The shape is a domain name, because an atproto handle is one: dot-separated
 * labels of letters, digits and hyphens, ending in an alphabetic TLD. That
 * final `[a-zA-Z]` class is doing real work — it means a decimal amount typed
 * into a comment ("@25.00") is not a candidate.
 *
 * Deliberately not a lookbehind, which would be the tidier way to express the
 * boundary: this module is imported by client code, and a regex literal is
 * parsed when the module loads rather than when the function runs, so an engine
 * without lookbehind support would fail at import time on a page that never
 * calls this.
 */
const HANDLE_IN_TEXT =
  /(^|[\s(,;:[])@((?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63})/;

/**
 * Pull the first `@handle` out of a comment, and give back the comment without
 * it.
 *
 * The first only. A comment naming two handles is either a mistake or somebody
 * trying to attribute a donation to a third party, and picking one of them is
 * not better than picking the first.
 *
 * Lowercased, because atproto handles are case-insensitive and are conventially
 * displayed lowercase — and because it is the key the resolver is asked about,
 * so "@Dame.is" and "@dame.is" must not become two different lookups.
 */
export function extractHandle(comment: string): {
  handle: string | null;
  rest: string;
} {
  const match = HANDLE_IN_TEXT.exec(comment);
  if (!match) return { handle: null, rest: comment };

  const [whole, boundary, handle] = match;
  // The boundary character belongs to the surrounding text, not to the token,
  // so it is put back — otherwise "thanks, @dame.is" loses its comma and reads
  // as "thanks".
  const rest = comment.replace(whole, boundary);
  return { handle: handle.toLowerCase(), rest };
}

/**
 * Collapse whitespace, close the hole the handle left behind, and cap the
 * length. Null if nothing worth printing is left.
 *
 * The middle step is what stops the attribution feature from making a mess of
 * ordinary sentences. Lifting the handle out of "thanks, @dame.is!" leaves
 * "thanks, !" — the comma and the exclamation mark were on either side of a
 * token that is now rendered elsewhere in the row. Three passes fix the shapes
 * that actually occur, in order: no space before closing punctuation, no comma
 * or colon left leaning against a full stop, and nothing dangling at the front.
 *
 * Deliberately conservative. It only ever deletes whitespace and punctuation
 * that has lost the word it belonged to, so a donor's actual words cannot be
 * rewritten by it — the failure mode is a comment that keeps a stray comma, not
 * one that says something else.
 */
export function tidyComment(text: string): string | null {
  const tidied = text
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;:)\]])/g, '$1')
    .replace(/[,;:]+(?=[.!?])/g, '')
    .replace(/^[\s,.;:!?)\]]+/, '')
    .trim();

  // A comment that was only punctuation around a handle — "(@dame.is)" — comes
  // through here with nothing in it and is not worth a line of its own. Letters,
  // digits or an emoji: a reply consisting of one 💜 is a real comment.
  if (!/[\p{L}\p{N}\p{Emoji_Presentation}]/u.test(tidied)) return null;
  if (tidied.length <= MAX_COMMENT_CHARS) return tidied;
  return `${tidied.slice(0, MAX_COMMENT_CHARS).trimEnd()}…`;
}

/**
 * What `projectDonation` gives back: the allowlisted fields, before the comment
 * has been through the content filter and before the handle has been resolved.
 * Both of those need machinery this module deliberately does not import — the
 * filter is a big module and the resolver is server-only — so they happen in
 * whatever server-side caller reads a source, which is the piece that is gone
 * while DONATIONS_ENABLED is false.
 */
export interface ProjectedDonation {
  id: string;
  amountUsd: number;
  createdAt: string;
  /** Raw donor text. Not safe to render until it has been moderated. */
  rawComment: string | null;
  /** False when the donor asked not to be named. */
  mayAttribute: boolean;
}

/**
 * Narrow one upstream donor row down to the five things this app will hold.
 *
 * This is the boundary described at the top of the file. Note the shape: every
 * field is read out by name into a fresh object. There is no spread and no
 * pass-through, so a field the upstream adds tomorrow arrives nowhere.
 *
 * Returns null rather than a partial row for anything malformed. A donation is
 * a small enough thing that half of one is not worth showing, and the upstream
 * is somebody else's undocumented endpoint — the correct response to a shape it
 * has changed into is to render one row fewer.
 */
export function projectDonation(value: unknown): ProjectedDonation | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;

  const id = row.id;
  if (typeof id !== 'number' && typeof id !== 'string') return null;
  const idText = String(id).trim();
  if (idText === '') return null;

  const createdAt = row.created_at;
  if (typeof createdAt !== 'string' || Number.isNaN(new Date(createdAt).getTime())) {
    return null;
  }

  // The amount, the anonymity flag and the comment all live on the nested
  // `transaction` object. `linkable_value` carries the amount too, as
  // "50.00 USD" — a string that would need splitting on a space and trusting
  // the currency suffix, where this one is already separated.
  const transaction = row.transaction;
  if (typeof transaction !== 'object' || transaction === null) return null;
  const tx = transaction as Record<string, unknown>;

  const amountUsd = toWholeDollars(tx.amount);
  // Zero covers both a missing amount and a gift under a dollar. Neither is
  // something to print: "Someone donated $0" reads as a bug at best and as a
  // slight at worst.
  if (amountUsd === null || amountUsd < 1) return null;

  // Anonymity is honoured strictly, and it beats a handle in the comment.
  // Those two signals can genuinely disagree — somebody ticks the box and then
  // signs their comment — and the box is the one that was presented to them as
  // a privacy choice, so it wins. Being wrongly left anonymous costs a person
  // an attribution they wanted; being wrongly named costs them the one they
  // asked for. Only the second is not recoverable by donating again.
  //
  // `=== true` rather than truthiness: the field is absent on some rows, and
  // absent has to mean "not anonymous" without a `null` being read as a tick.
  const mayAttribute = tx.is_anonymous !== true;

  const comment = tx.comment;
  const rawComment = typeof comment === 'string' && comment.trim() !== '' ? comment : null;

  return { id: idText, amountUsd, createdAt, rawComment, mayAttribute };
}

/**
 * Narrow whatever a donations route answered with.
 *
 * The browser re-checks the server's output rather than trusting it, for the
 * reason `parseFundraiserTotal` does: such a response is CDN-cached, so a copy
 * minted by an older deployment can outlive the code that made it. Still called
 * with the feature off, where it receives undefined and answers with an empty
 * list.
 */
export function parseDonation(value: unknown): Donation | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;

  const id = typeof row.id === 'string' ? row.id.trim() : '';
  if (id === '') return null;

  const amountUsd = toWholeDollars(row.amountUsd);
  if (amountUsd === null || amountUsd < 1) return null;

  const createdAt = row.createdAt;
  if (typeof createdAt !== 'string' || Number.isNaN(new Date(createdAt).getTime())) {
    return null;
  }

  const comment = typeof row.comment === 'string' && row.comment !== '' ? row.comment : null;
  const handle = typeof row.handle === 'string' && row.handle !== '' ? row.handle : null;

  return { id, amountUsd, createdAt, comment, handle };
}

/** The same, for a list, dropping anything that does not parse. */
export function parseDonations(value: unknown): Donation[] {
  if (!Array.isArray(value)) return [];
  const rows: Donation[] = [];
  for (const item of value) {
    const parsed = parseDonation(item);
    if (parsed !== null) rows.push(parsed);
    if (rows.length >= MAX_DONATIONS) break;
  }
  return rows;
}

/**
 * What a donation row says, as one string.
 *
 * Here rather than in the component because the accessible name needs the same
 * sentence, and two copies of it would drift. `formatUsd` is not used: it lives
 * in lib/fundraiser next to the total, and importing it here for one row would
 * make this module depend on that one for formatting as well as for the page id.
 * The row prints whole dollars with a comma, which is all `Intl` is needed for.
 */
const MONEY = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

export function donationAmount(donation: Donation): string {
  return MONEY.format(donation.amountUsd);
}
