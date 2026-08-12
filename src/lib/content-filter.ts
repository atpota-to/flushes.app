/**
 * Content moderation for flush text and replies.
 *
 * What this replaced: a 40-word array, seven hand-written slur regexes, and a
 * de-obfuscation pass built from `String.replace` chains. Three things were
 * wrong with it beyond the fact that nobody maintains a word list by hand.
 *
 * 1. It had one verdict. Every hit — a slur, "damn", the word "sex" — dropped
 *    the whole record from every surface. That is the wrong response to most
 *    of the list and it is invisible to the author, whose own flush silently
 *    stops existing.
 * 2. Words of four characters or fewer were matched as bare substrings, so
 *    "is in class", "passing time" and "brushing up on a skill" were dropped
 *    from the feed (AUDIT.md §12). The classic Scunthorpe problem, shipped.
 * 3. Obfuscation handling was ad-hoc: `0→o`, `$→s`, strip `.`/`-`/`_`, which
 *    covers the laziest evasions and nothing else.
 *
 * The matching is now `obscenity`, which exists for this and does all three
 * properly: word-boundary assertions and a whitelist for (2), and a transformer
 * pipeline — Unicode confusables, leetspeak, duplicate collapsing, non-alpha
 * skipping — for (3). What stays local is *policy*: which terms this app cares
 * about, how severe each one is, and what happens as a result.
 *
 * The policy has two tiers, which is the substantive change:
 *
 *   hate / spam  → hide.  The record is dropped from feeds, as before.
 *   profanity    → mask.  The record renders with the word asterisked out.
 *
 * and it is asymmetric between writing and reading, per AUDIT.md §12. The
 * write path (`violatesPostingRules`) rejects anything at all, because that is
 * a real signal to a real person who can edit the text. The read path
 * (`containsBannedWords`) hides only the top tier, because these records are
 * already public in the author's repo and on the firehose — deleting a
 * stranger's flush from our feed over "damn" is cosmetic, and it is exactly
 * what made people's own flushes vanish with no explanation.
 */

import {
  DataSet,
  RegExpMatcher,
  TextCensor,
  asteriskCensorStrategy,
  englishDataset,
  englishRecommendedTransformers,
  parseRawPattern,
  type MatchPayload,
} from 'obscenity';

import { isAllowedEmoji as isAllowedFlushEmoji } from './flush-emoji';

export type ContentSeverity = 'hate' | 'spam' | 'profanity';

/** What a caller should do with the text. */
export type ContentAction = 'allow' | 'mask' | 'hide';

export type ContentMatch = {
  /** The canonical term, not the text that matched it: `n1gg3r` reports `nigger`. */
  readonly term: string;
  readonly severity: ContentSeverity;
  /** Index into the original string of the first character of the match, as `String.slice` counts. */
  readonly startIndex: number;
  /** Index of the last character of the match, inclusive. */
  readonly endIndex: number;
  /**
   * Length of the match in code points, which is not `endIndex - startIndex + 1`
   * when the match spans an astral-plane character — the two are counted
   * differently by obscenity and both are needed to censor correctly.
   */
  readonly matchLength: number;
};

export type ContentVerdict = {
  readonly action: ContentAction;
  /**
   * Positions in the *original* string, so they can be used to censor it.
   *
   * A hidden verdict may carry no matches at all: the term that triggered it
   * can have been found only in the de-obfuscated copy built below, whose
   * indices do not map back. Hiding needs no positions, so this is fine —
   * but it is why `action` is the thing to branch on and not `matches.length`.
   */
  readonly matches: readonly ContentMatch[];
};

const SEVERITY_ACTION: Readonly<Record<ContentSeverity, ContentAction>> = {
  hate: 'hide',
  spam: 'hide',
  profanity: 'mask',
};

const ACTION_RANK: Readonly<Record<ContentAction, number>> = {
  allow: 0,
  mask: 1,
  hide: 2,
};

/**
 * Terms from obscenity's English dataset that this app treats as hate speech
 * rather than as profanity — the difference between hiding a record and
 * asterisking a word in it.
 *
 * Keyed by the dataset's own `originalWord` metadata. That coupling is why the
 * test file asserts on each of these by behaviour rather than by looking the
 * key up: if an upstream rename ever makes an entry here match nothing, the
 * term quietly demotes to the mask tier, and only a "this must be hidden"
 * assertion catches it.
 */
const HATE_TERMS: ReadonlySet<string> = new Set([
  'abeed',
  'abo',
  'africoon',
  'arabush',
  'boonga',
  'chingchong',
  'chink',
  'dyke',
  'fag',
  'kike',
  'negro',
  'nigger',
  'retard',
  'spastic',
  'tranny',
]);

/**
 * Terms obscenity flags that this product exists to talk about.
 *
 * "is taking a shit" is the single most on-brand flush there is, and none of
 * these were in the old blocklist, so masking them now would be a visible
 * regression on records already published. Anatomical rather than abusive, and
 * squarely on topic for a site whose tagline is "The Decentralized Toilet
 * Network of Planet Earth".
 *
 * This is the one line to change if the "semi-family-friendly restroom" copy
 * in the compose error is meant literally: delete an entry and it goes back to
 * being masked on display and rejected at write time.
 */
const PERMITTED_TERMS: ReadonlySet<string> = new Set(['shit', 'piss', 'turd', 'anus']);

/**
 * Whitelist additions on top of the dataset's own 66 entries.
 *
 * Each is a real false positive confirmed against the built matcher, not a
 * guess: obscenity already whitelists `cockney`, `shitake` and `cumb`, but not
 * these. Matched literally, so an entry only has to be the surrounding word.
 */
const EXTRA_WHITELIST: readonly string[] = [
  'cockpit',
  'cockroach',
  'cockatoo',
  'cockerel',
  'cockle',
  'peacock',
  'shuttlecock',
  'hancock',
  'babcock',
  'dickinson',
  'dickie',
  'shiitake',
  'pissarro',
  'cumin',
  'penistone',
  'kaffir lime',
];

/**
 * Terms the English dataset does not carry, or does not carry at the severity
 * this app wants.
 *
 * Patterns are obscenity's syntax, where `|` is a word-boundary assertion —
 * that boundary is why `coon` does not fire on "raccoon", "cocoon" or "tycoon"
 * and `spic` does not fire on "despicable", so these need no whitelist of
 * their own.
 *
 * Doubled letters are written singly unless the letter is one of `beglos`.
 * Those six are the only ones the recommended duplicate-collapsing transformer
 * preserves, so a pattern spelled `goddamn` is compared against a transformed
 * `godamn` and never matches. Hence `godamn`, `kafir`, `ziperhead`.
 */
const EXTRA_TERMS: ReadonlyArray<{
  readonly term: string;
  readonly severity: ContentSeverity;
  readonly patterns: readonly string[];
}> = [
  // Slurs absent from the English dataset. `coon` is the one the old
  // EXPLICIT_SLUR_REGEXES covered that obscenity does not, so dropping it here
  // would be a straight regression; the rest close gaps that list also had.
  { term: 'coon', severity: 'hate', patterns: ['|coon|', '|coons|', '|coonery|'] },
  { term: 'gook', severity: 'hate', patterns: ['|gook|', '|gooks|'] },
  { term: 'spic', severity: 'hate', patterns: ['|spic|', '|spics|'] },
  { term: 'beaner', severity: 'hate', patterns: ['|beaner|', '|beaners|'] },
  { term: 'wetback', severity: 'hate', patterns: ['|wetback|', '|wetbacks|'] },
  { term: 'raghead', severity: 'hate', patterns: ['|raghead|', '|ragheads|'] },
  { term: 'towelhead', severity: 'hate', patterns: ['|towelhead|', '|towelheads|'] },
  { term: 'paki', severity: 'hate', patterns: ['|paki|', '|pakis|'] },
  { term: 'jap', severity: 'hate', patterns: ['|jap|', '|japs|'] },
  { term: 'chinaman', severity: 'hate', patterns: ['|chinaman|', '|chinamen|'] },
  { term: 'darkie', severity: 'hate', patterns: ['|darkie|', '|darky|', '|darkies|'] },
  { term: 'jigaboo', severity: 'hate', patterns: ['|jigaboo|', '|jigaboos|'] },
  { term: 'zipperhead', severity: 'hate', patterns: ['|ziperhead|', '|ziperheads|'] },
  { term: 'kaffir', severity: 'hate', patterns: ['|kafir|', '|kafirs|'] },
  { term: 'wog', severity: 'hate', patterns: ['|wog|', '|wogs|'] },
  { term: 'heeb', severity: 'hate', patterns: ['|heeb|', '|heebs|'] },
  { term: 'mongoloid', severity: 'hate', patterns: ['|mongoloid|', '|mongoloids|'] },
  { term: 'shemale', severity: 'hate', patterns: ['|shemale|', '|shemales|'] },
  { term: 'ladyboy', severity: 'hate', patterns: ['|ladyboy|', '|ladyboys|'] },
  { term: 'trannie', severity: 'hate', patterns: ['|tranie|', '|tranies|'] },

  // Mild profanity the dataset leaves out. Masked, not hidden — which is the
  // entire point of the tiering: "is damn tired" used to be dropped outright.
  { term: 'damn', severity: 'profanity', patterns: ['|damn|', '|damned|', '|damnit|', '|godamn|'] },
  { term: 'bollocks', severity: 'profanity', patterns: ['|bolocks|', '|bolox|'] },
  { term: 'bugger', severity: 'profanity', patterns: ['|buger|', '|bugering|'] },
];

/**
 * Spam, kept as plain regexes rather than obscenity phrases.
 *
 * Two reasons. The signal here is punctuation-bearing (`discord.gg`, `t.me/`)
 * and obscenity's blacklist transformers strip exactly that punctuation before
 * matching, so the patterns would have to be written in a mangled form that
 * reads as a typo. And spam is hide-only, so it never needs match positions to
 * censor with — a boolean `test` is the whole requirement.
 *
 * Note what is deliberately absent: the old list banned the bare words
 * "bitcoin", "ethereum", "cryptocurrency", "pyramid" and "scheme", so a flush
 * mentioning bitcoin at all was dropped. The scam is the pitch, not the noun.
 */
const SPAM_PATTERNS: readonly RegExp[] = [
  /\bdiscord\s*\.\s*gg\b/i,
  /\btelegram\s*\.\s*me\b/i,
  /\bt\s*\.\s*me\s*\//i,
  /\b(?:bit\s*\.\s*ly|tinyurl\s*\.\s*com)\b/i,
  /\bviagra\b/i,
  /\bcialis\b/i,
  /\b(?:make|earn)\s+(?:some\s+)?(?:easy|fast|quick|real)?\s*(?:money|cash)\s+(?:fast|quick|now|online|today)\b/i,
  /\bget\s+rich\s+(?:quick|fast)\b/i,
  /\bpyramid\s+scheme\b/i,
  /\bponzi\b/i,
  /\bfree\s+(?:bitcoin|crypto|ethereum|nft)s?\b/i,
  /\b(?:bitcoin|crypto|ethereum|nft)\s+giveaway\b/i,
  /\bclick\s+(?:here|this|the\s+link)\b/i,
  /\bpenis\s+enlarge/i,
];

const englishTerms = englishDataset.build();

/**
 * Matcher for obscenity's English dataset, whitelist-extended.
 *
 * Built once at module load rather than per call: `RegExpMatcher` compiles
 * every pattern in its constructor, and this file is called once per feed row
 * on both the server and the client.
 */
const englishMatcher = new RegExpMatcher({
  ...englishTerms,
  whitelistedTerms: [...(englishTerms.whitelistedTerms ?? []), ...EXTRA_WHITELIST],
  ...englishRecommendedTransformers,
});

const extraDataset = new DataSet<{ term: string; severity: ContentSeverity }>();
for (const { term, severity, patterns } of EXTRA_TERMS) {
  extraDataset.addPhrase((phrase) => {
    let built = phrase;
    for (const raw of patterns) built = built.addPattern(parseRawPattern(raw));
    return built.setMetadata({ term, severity });
  });
}

const extraMatcher = new RegExpMatcher({
  ...extraDataset.build(),
  ...englishRecommendedTransformers,
});

const censor = new TextCensor().setStrategy(asteriskCensorStrategy());

/**
 * Collapse the one evasion the transformer pipeline does not cover: a word
 * spelled out one letter at a time, `n i g g e r` or `f.a.g`.
 *
 * obscenity's `skipNonAlphabetic` transformer removes the separators but the
 * word-boundary assertions in the patterns are evaluated against the original
 * positions, so each letter still reads as its own word and nothing matches.
 * The old filter handled this by splicing `\s*` between every character of
 * every banned word, which also matched across unrelated words.
 *
 * Only runs of three or more *single* letters are joined, which is what makes
 * this safe: "an us" and "s hit" stay as they are — obscenity whitelists both
 * — because neither is a run of single letters.
 *
 * The result is a different string with different offsets, so it feeds the
 * hide decision only, never the censoring.
 */
const ZERO_WIDTH = /[\u200B-\u200F\u2060\uFEFF]/g;
const LETTER_RUN =
  /(?:(?<![\p{L}\p{N}])\p{L}(?![\p{L}\p{N}])[^\p{L}\p{N}]{1,3}){2,}(?<![\p{L}\p{N}])\p{L}(?![\p{L}\p{N}])/gu;

function deobfuscate(text: string): string {
  return text
    .replace(ZERO_WIDTH, '')
    .replace(LETTER_RUN, (run) => run.replace(/[^\p{L}\p{N}]/gu, ''));
}

/**
 * A match on the English dataset, classified by this app's policy — or null if
 * the term is one this product exists to talk about.
 *
 * `phraseMetadata` is typed as optional because obscenity allows phrases
 * without metadata; every phrase in the English dataset carries some, so the
 * null branch is unreachable in practice and is here rather than asserted away.
 */
function fromEnglish(payload: MatchPayload): ContentMatch | null {
  const { phraseMetadata } = englishDataset.getPayloadWithPhraseMetadata(payload);
  if (!phraseMetadata) return null;

  const { originalWord } = phraseMetadata;
  if (PERMITTED_TERMS.has(originalWord)) return null;

  return {
    term: originalWord,
    severity: HATE_TERMS.has(originalWord) ? 'hate' : 'profanity',
    startIndex: payload.startIndex,
    endIndex: payload.endIndex,
    matchLength: payload.matchLength,
  };
}

function fromExtra(payload: MatchPayload): ContentMatch | null {
  const { phraseMetadata } = extraDataset.getPayloadWithPhraseMetadata(payload);
  if (!phraseMetadata) return null;

  return {
    term: phraseMetadata.term,
    severity: phraseMetadata.severity,
    startIndex: payload.startIndex,
    endIndex: payload.endIndex,
    matchLength: payload.matchLength,
  };
}

function collectMatches(text: string): ContentMatch[] {
  const matches: ContentMatch[] = [];

  for (const payload of englishMatcher.getAllMatches(text)) {
    const match = fromEnglish(payload);
    if (match) matches.push(match);
  }

  for (const payload of extraMatcher.getAllMatches(text)) {
    const match = fromExtra(payload);
    if (match) matches.push(match);
  }

  matches.sort((a, b) => a.startIndex - b.startIndex || a.endIndex - b.endIndex);
  return matches;
}

/** Whether text hits the hide tier, ignoring positions. Used on the de-obfuscated copy. */
function hitsHideTier(text: string): boolean {
  if (SPAM_PATTERNS.some((re) => re.test(text))) return true;
  return collectMatches(text).some((match) => SEVERITY_ACTION[match.severity] === 'hide');
}

const ALLOWED: ContentVerdict = { action: 'allow', matches: [] };

/**
 * Bounded memo, because the same string is judged repeatedly: `moderateText`
 * evaluates once to decide and again inside `sanitizeText` to censor, and the
 * profile page and feed row call `sanitizeText` up to four times on one entry
 * inside a single render to build a truncated label.
 *
 * Keyed on the exact input. Flush text is capped at 236 bytes by the lexicon,
 * so the worst case here is a few hundred kilobytes; entries are evicted
 * oldest-first, which for a feed render is also least-recently-used.
 */
const VERDICT_CACHE = new Map<string, ContentVerdict>();
const VERDICT_CACHE_LIMIT = 512;

/**
 * The one place text is judged. Everything else in this file is a view of it.
 */
export function evaluateContent(text: string): ContentVerdict {
  if (!text) return ALLOWED;

  const cached = VERDICT_CACHE.get(text);
  if (cached) return cached;

  const matches = collectMatches(text);

  let action: ContentAction = 'allow';
  for (const match of matches) {
    const candidate = SEVERITY_ACTION[match.severity];
    if (ACTION_RANK[candidate] > ACTION_RANK[action]) action = candidate;
  }

  // Spam is position-free, and the de-obfuscated copy has positions that do not
  // map back to `text` — so both can only raise the action, never add matches.
  if (action !== 'hide' && SPAM_PATTERNS.some((re) => re.test(text))) {
    action = 'hide';
  }
  if (action !== 'hide') {
    const collapsed = deobfuscate(text);
    if (collapsed !== text && hitsHideTier(collapsed)) action = 'hide';
  }

  const verdict: ContentVerdict = { action, matches };

  if (VERDICT_CACHE.size >= VERDICT_CACHE_LIMIT) {
    const oldest = VERDICT_CACHE.keys().next();
    if (!oldest.done) VERDICT_CACHE.delete(oldest.value);
  }
  VERDICT_CACHE.set(text, verdict);

  return verdict;
}

/**
 * The read-path gate: should this record be dropped from the feed entirely?
 *
 * True only for the hide tier — hate speech and spam. Ordinary profanity now
 * returns false here and is handled by `sanitizeText` on the way to the screen,
 * which is the change AUDIT.md §12 asked for: the record stays, the app
 * expresses an opinion about it.
 *
 * The name is unchanged because ~20 call sites use it and the question they
 * are asking ("do we refuse to show this?") is unchanged.
 */
export function containsBannedWords(text: string): boolean {
  return evaluateContent(text).action === 'hide';
}

/**
 * The write-path gate: would posting this text be rejected?
 *
 * Stricter than the read path on purpose. Here there is a person looking at a
 * compose box who can rewrite the sentence, so flagging "damn" is a useful
 * thing to say; on the read path the same flag would be us deleting a
 * stranger's record after the fact.
 */
export function violatesPostingRules(text: string): boolean {
  return evaluateContent(text).action !== 'allow';
}

/**
 * What to tell somebody whose flush the write path just refused.
 *
 * Two messages, because the write path refuses two different things and both
 * modals used to answer with the same swearing joke: "looks like you have a
 * potty mouth. Try flushing again, but go a bit easier on the language
 * please... this is a semi-family-friendly restroom". That is a fair reply to
 * "damn". It is the wrong reply to a slur, and it is useless to somebody
 * pasting a crypto link, who retypes the same link and fails again with no
 * idea why.
 *
 * Exported from here rather than written at each call site, which is how the
 * two modals came to carry different wording for the same refusal.
 *
 * Null means the text is fine.
 */
export function postingRejection(text: string): string | null {
  const { action } = evaluateContent(text);
  if (action === 'allow') return null;
  return action === 'hide'
    ? 'Flushes will not post that. Slurs and spam links are the two things it turns away.'
    : 'That is a bit strong for a public restroom. Try it again with milder language.';
}

/**
 * Asterisk out every match, preserving length and surrounding text.
 *
 * Applied to text that has usually been gated already, so in practice it is
 * masking the profanity tier. Hate matches are censored too rather than being
 * special-cased, so that a caller which sanitises *without* gating first cannot
 * leak one through — the feed row and profile page both do exactly that, on
 * substrings they slice for a truncated label.
 */
export function sanitizeText(text: string): string {
  if (!text) return text;

  const { matches } = evaluateContent(text);
  if (matches.length === 0) return text;

  return censor.applyTo(
    text,
    matches.map((match) => ({
      termId: 0,
      startIndex: match.startIndex,
      endIndex: match.endIndex,
      matchLength: match.matchLength,
    })),
  );
}

/**
 * Gate and censor in one call, for the read paths that do both back to back.
 *
 * Returns `null` for a record that should not be rendered, and the censored
 * text otherwise — which collapses the `if (containsBannedWords(t)) return
 * null; ... text: sanitizeText(t)` pair that appears in the feed route, the
 * replies route, `og-data` and the profile page.
 */
export function moderateText(text: string): string | null {
  const verdict = evaluateContent(text);
  if (verdict.action === 'hide') return null;
  if (verdict.action === 'allow') return text;
  return sanitizeText(text);
}

/**
 * Whether the text contains a slur specifically, as opposed to any banned
 * content. Kept for callers that want to distinguish hate speech from spam.
 */
export function containsExplicitSlurs(text: string): boolean {
  return evaluateContent(text).matches.some((match) => match.severity === 'hate');
}

/**
 * Checks if a character is one of our allowed emojis
 * @param emoji The emoji character to check
 * @returns True if the emoji is in our allowed list
 */
export function isAllowedEmoji(emoji: string): boolean {
  // The list lives in flush-emoji.ts. It used to be declared inline here —
  // function-local, so it was also re-allocated on every call.
  return isAllowedFlushEmoji(emoji);
}
