/**
 * What a surface prints for a flush: whose it is, and what it says.
 *
 * Both answers were computed independently on each surface, and the copies had
 * drifted. `displayText` in the feed and `flushTextFor` on the profile were the
 * same logic with the same hardcoded 60 and 63; the permalink applied neither,
 * so a `.is` author's flush read "is is flushing" on the one page built to
 * display it and read correctly on the two that truncate it. Author naming had
 * four versions: the feed accepted anything that was not the literal
 * `'unknown'` or a `did:` prefix, `ReplyThread` tested against a handle grammar,
 * and the feed route invented a fifth encoding of its own.
 *
 * Nothing here touches the network or React, so it is all directly testable —
 * which is the point, since every one of the drifted copies typechecked.
 */
import { sanitizeText } from './content-filter';

/**
 * Longest flush text a list row prints before it ellipses.
 *
 * Not the same limit as the composer's `MAX_FLUSH_LENGTH` (59) and not derived
 * from it: that one governs what may be written, this one governs how much of
 * an arbitrary record — including one written by another client, which is not
 * bound by this app's composer — a row will show. They are close enough that
 * flushes posted here never ellipse, which is intended.
 */
export const DISPLAY_LIMIT = 60;

/** Enough of a DID to tell two authors apart without crowding the timestamp. */
const DID_VISIBLE_CHARS = 18;

/**
 * Handles arrive from strangers' repos by way of Constellation and a `getRecord`
 * on their PDS, so they are untrusted like every other field: blank, containing
 * a slash, or the reserved `.invalid` TLD that atproto tooling stores for a
 * handle which failed bidirectional verification. Any of those interpolated
 * into `/profile/<handle>` is a link to a page that cannot load, so a row shows
 * the DID inertly instead of offering a dead end.
 */
const HANDLE_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

/**
 * The handle if it is one, else null.
 *
 * This is the single guard the two placeholder encodings both have to fail, and
 * they do: `'unknown'` has no dot, a bare `did:plc:…` has a colon, and the
 * `e5cd12ab...` string the feed route used to build has three empty labels at
 * the end. Each of those previously reached `/profile/<it>` as a live link to a
 * guaranteed 404.
 */
export function linkableHandle(handle: string | null | undefined): string | null {
  if (typeof handle !== 'string') return null;
  const trimmed = handle.trim().replace(/^@/, '');
  if (!HANDLE_PATTERN.test(trimmed)) return null;
  if (trimmed.toLowerCase().endsWith('.invalid')) return null;
  return trimmed;
}

/** A DID cut to a length that fits beside a timestamp. */
export function shortenDid(did: string | null | undefined): string {
  if (typeof did !== 'string' || did === '') return 'unknown author';
  return did.length > DID_VISIBLE_CHARS ? `${did.slice(0, DID_VISIBLE_CHARS)}…` : did;
}

/**
 * What to call this author in prose — in a row, a button label, a heading.
 *
 * `@handle` when there is one, and the shortened DID when there is not. The DID
 * is deliberately not prefixed with `@`: it is not a handle, and printing
 * `@did:plc:…` invites the reader to type it somewhere a handle goes.
 */
export function authorName(handle: string | null | undefined, did: string | null | undefined): string {
  const linkable = linkableHandle(handle);
  return linkable ? `@${linkable}` : shortenDid(did);
}

/**
 * The whole of what a flush says, with no length limit applied.
 *
 * The `.is` branch exists because "@dame.is is flushing" reads as a stutter, so
 * the leading "is " is dropped for handles that already end in it. Records store
 * the "is " either way, so this is a display concern only and every surface has
 * to make the same choice — which was the bug.
 *
 * Sanitises rather than trusting the caller. Every current caller is handed
 * text that a route already ran `moderateText` over, so this is the second pass
 * in each case; it is idempotent (the censor writes asterisks, which match
 * nothing) and it means a new surface cannot render a slur by forgetting a step.
 */
export function flushBody(
  text: string | null | undefined,
  handle: string | null | undefined,
): string {
  const endsWithIs = Boolean(linkableHandle(handle)?.toLowerCase().endsWith('.is'));

  if (!text) return endsWithIs ? 'flushing' : 'is flushing';

  const clean = sanitizeText(text);
  return endsWithIs && clean.toLowerCase().startsWith('is ') ? clean.slice(3) : clean;
}

/**
 * The same text cut to one line, for surfaces that render a list.
 *
 * Split from `flushBody` rather than folded into it because the permalink is
 * the page you open to read the whole thing: truncating there would make the
 * only surface that shows a full flush show a shorter one than the feed.
 *
 * Counts code points, not UTF-16 units. `'🚽'.length` is 2, so slicing a string
 * of emoji at 60 units can land between a surrogate pair and print a lone
 * replacement character; the composer's own limit counts units, but that
 * governs input, and a record from another client is not bound by it.
 */
export function truncateFlushText(body: string, limit: number = DISPLAY_LIMIT): string {
  const points = Array.from(body);
  return points.length > limit ? `${points.slice(0, limit).join('')}...` : body;
}
