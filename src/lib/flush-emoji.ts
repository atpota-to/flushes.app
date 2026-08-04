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
