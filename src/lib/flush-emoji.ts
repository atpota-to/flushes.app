/**
 * The single source of truth for the flush emoji set.
 *
 * This array was previously copy-pasted into eight files, two of them
 * carrying "keep in sync with..." comments as the only enforcement. That was
 * worse than ordinary duplication because the copies served three different
 * roles — the render palette, the write-time validation allowlist, and the
 * emoji-extraction lookup — so a copy drifting in `api-client.ts` corrupted
 * the record that got stored rather than merely changing what was displayed.
 */

export const FLUSH_EMOJIS = [
  '🚽', '🧻', '💩', '💨', '🚾', '🧼', '🪠', '🚻', '🩸', '💧', '💦', '😌',
  '😣', '🤢', '🤮', '🥴', '😮‍💨', '😳', '😵', '🌾', '🍦', '📱', '📖', '💭',
  '1️⃣', '2️⃣', '🟡', '🟤', '🏳️‍⚧️', '⚧️',
] as const;

export type FlushEmoji = (typeof FLUSH_EMOJIS)[number];

/** The emoji used when none was chosen, or when a stored one isn't recognised. */
export const DEFAULT_FLUSH_EMOJI: FlushEmoji = '🚽';

/**
 * Where the composer's picker points when it opens.
 *
 * Not `DEFAULT_FLUSH_EMOJI`, deliberately. That constant's job is to stand in
 * for a missing or unrecognised value on a record that already exists, and
 * reusing it as the composer's starting point made it something else: whatever
 * the picker opens on is what a flush gets unless somebody goes and changes it,
 * so the posted emoji skewed hard to the toilet. It is worst on the dial, which
 * shows the one under the lens and two either side and nothing else, but the
 * grid has the same default and the same pull.
 *
 * The palette is untouched — `FLUSH_EMOJIS` is still the order the dial is wound
 * in, all this moves is where it is pointing when the sheet opens.
 */
export function randomFlushEmoji(): FlushEmoji {
  return FLUSH_EMOJIS[Math.floor(Math.random() * FLUSH_EMOJIS.length)];
}

const EMOJI_SET: ReadonlySet<string> = new Set(FLUSH_EMOJIS);

export function isAllowedEmoji(emoji: string): boolean {
  return EMOJI_SET.has(emoji);
}

/** Narrow an untrusted stored value to a known emoji, falling back to the default. */
export function toFlushEmoji(value: unknown): FlushEmoji {
  return typeof value === 'string' && isAllowedEmoji(value)
    ? (value as FlushEmoji)
    : DEFAULT_FLUSH_EMOJI;
}

/**
 * Spoken names for the set.
 *
 * A button whose only content is a glyph has the glyph as its accessible name,
 * so without these a screen reader announces thirty controls that differ only
 * by whatever its own emoji dictionary happens to say — several of them ("2️⃣",
 * "🟤") read as a number or a colour with no hint of what picking them means
 * here.
 *
 * Here rather than beside the one picker that first needed them, because there
 * are now three: the composer's reel, the edit sheet's, and the reaction bar,
 * which takes this map through `REACTION_EMOJI_LABELS`. The
 * `Record<FlushEmoji, string>` annotation is the point of the type — a
 * thirty-first entry in `FLUSH_EMOJIS` fails the build here until it has been
 * given a name, rather than shipping one unlabelled button.
 */
export const FLUSH_EMOJI_LABELS: Record<FlushEmoji, string> = {
  '🚽': 'Toilet',
  '🧻': 'Toilet paper',
  '💩': 'Poo',
  '💨': 'Gust of wind',
  '🚾': 'Water closet sign',
  '🧼': 'Soap',
  '🪠': 'Plunger',
  '🚻': 'Restroom sign',
  '🩸': 'Drop of blood',
  '💧': 'Droplet',
  '💦': 'Splashing droplets',
  '😌': 'Relieved face',
  '😣': 'Persevering face',
  '🤢': 'Nauseated face',
  '🤮': 'Face vomiting',
  '🥴': 'Woozy face',
  '😮‍💨': 'Face exhaling',
  '😳': 'Flushed face',
  '😵': 'Knocked out face',
  '🌾': 'Sheaf of rice',
  '🍦': 'Soft serve ice cream',
  '📱': 'Mobile phone',
  '📖': 'Open book',
  '💭': 'Thought bubble',
  '1️⃣': 'Number one',
  '2️⃣': 'Number two',
  '🟡': 'Yellow circle',
  '🟤': 'Brown circle',
  '🏳️‍⚧️': 'Transgender flag',
  '⚧️': 'Transgender symbol',
};
