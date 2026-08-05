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

/**
 * The palette, in the order the dial is wound in.
 *
 * Grouped rather than chronological, and the grouping is the whole of the
 * ordering rule: the dial shows five emoji at a time, so what sits either side
 * of the one under the lens is most of what anybody browsing ever sees.
 * Appending each new arrival to the end would have left the faces scattered
 * through four separate runs — and a set this size is navigable only if turning
 * the dial a little lands you somewhere related.
 *
 * Nothing persists an index into this array. Stored records carry the glyph
 * itself, so a regroup is a change to what the dial looks like and to nothing
 * else; the two stats routes that index it are building mock data for local
 * development.
 */
export const FLUSH_EMOJIS = [
  // The room and what is in it.
  '🚽', '🧻', '💩', '💨', '🚾', '🧼', '🪠', '🚻', '🫧',
  // Signage, and reasons to keep the door shut.
  '📵', '🆘', '☣️', '🦠',
  // Fluids, and one that is not.
  '🩸', '💧', '💦', '💥',
  // How it is going.
  '😌', '😣', '🤢', '🤮', '🥴', '😮‍💨', '😳', '😵',
  '🥵', '🥶', '🫨', '🫩', '🫪', '🫡', '🤠', '😶‍🌫️',
  // What you took in with you.
  '🌾', '🍦', '☕️', '🫐', '🍑', '🍌', '📱', '📖', '💭',
  // Numbers, then round things.
  '1️⃣', '2️⃣', '🟡', '🟤', '🌝', '🌚', '🌞',
  // Flags.
  '🏳️‍⚧️', '⚧️', '🏳️‍🌈', '🏳️',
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
 *
 * `pool` is how a preference reaches this: somebody who has turned half the
 * palette off in /settings should not be started on one of the halves they
 * turned off. An empty pool cannot be drawn from, and rather than throw at the
 * one call site that opens a composer, it falls back to the default — which is
 * also what the settings page's own "keep at least one" rule makes unreachable.
 */
export function randomFlushEmoji(
  pool: readonly FlushEmoji[] = FLUSH_EMOJIS,
): FlushEmoji {
  if (pool.length === 0) return DEFAULT_FLUSH_EMOJI;
  return pool[Math.floor(Math.random() * pool.length)];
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
  '🫧': 'Bubbles',
  '📵': 'No mobile phones',
  '🆘': 'SOS button',
  '☣️': 'Biohazard',
  '🦠': 'Microbe',
  '💥': 'Collision',
  '🥵': 'Hot face',
  '🥶': 'Cold face',
  '🫨': 'Shaking face',
  '🫩': 'Face with bags under eyes',
  '🫪': 'Distorted face',
  '🫡': 'Saluting face',
  '🤠': 'Cowboy hat face',
  '😶‍🌫️': 'Face in clouds',
  '☕️': 'Hot beverage',
  '🫐': 'Blueberries',
  '🍑': 'Peach',
  '🍌': 'Banana',
  '🌝': 'Full moon face',
  '🌚': 'New moon face',
  '🌞': 'Sun with face',
  '🏳️‍🌈': 'Rainbow flag',
  '🏳️': 'White flag',
};
