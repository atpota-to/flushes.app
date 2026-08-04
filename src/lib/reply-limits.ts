/**
 * The two caps on a reply's text, and the counter that measures the first of
 * them — with no AT Protocol SDK attached.
 *
 * Same reasoning as `src/lib/scope-error.ts`: the composer needs to display the
 * same number the validator will enforce, but `src/lib/api-client.ts` imports
 * `@atproto/oauth-client-browser` and `@atproto/api` at module scope, so
 * importing a counter from there put the whole SDK in the initial bundle of
 * every route that renders `ReplyThread`. These three exports have no
 * dependencies of their own, so they live in a leaf module and `api-client.ts`
 * re-exports them. There is still one definition of each; §3's single source of
 * truth is intact, and `createReply` still enforces both caps.
 */

/** The lexicon's `maxGraphemes` for `im.flushing.reply.text`. */
export const MAX_REPLY_GRAPHEMES = 240;

/**
 * The lexicon's `maxLength` for the same field. Lexicon `maxLength` counts
 * UTF-8 *bytes*, not characters, and the two limits are not redundant: 240
 * graphemes of family-emoji ZWJ sequences is comfortably over 1000 bytes, so a
 * reply can satisfy the grapheme cap and still be rejected by a PDS that
 * validates the record. Checking both means the user finds out in the composer
 * instead of after pressing send.
 */
export const MAX_REPLY_BYTES = 1000;

/**
 * A segmenter is stateless and creating one is not free, so it is built once.
 * `Intl.Segmenter` is missing on older Safari and on Firefox before 125; the
 * fallback counts code points, which is still strictly better than `.length`
 * (it at least keeps a non-BMP emoji as one unit) even though it over-counts
 * ZWJ sequences and combining marks.
 */
const graphemeSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/**
 * Count user-perceived characters.
 *
 * The flush composer caps its text with `String.length`, which counts UTF-16
 * code units: 🚽 costs 2 and 👨‍👩‍👧‍👦 costs 11, so an emoji-heavy status hits the
 * limit at a fraction of the advertised length. That is a known bug (see
 * TODO.md) and is not reproduced here — `maxGraphemes` in the lexicon means
 * graphemes, and this is what counts them.
 *
 * Exported so the reply composer displays the same number `createReply` will
 * enforce; a counter that disagrees with the validator is its own bug.
 */
export function countGraphemes(text: string): number {
  if (graphemeSegmenter) {
    return Array.from(graphemeSegmenter.segment(text)).length;
  }
  return Array.from(text).length;
}
