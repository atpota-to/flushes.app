/**
 * What a person has decided about how this app behaves, and how that survives
 * a change of device.
 *
 * Deliberately a leaf: no React, no DOM beyond `localStorage` behind a guard,
 * and nothing from the AT Protocol SDK. The context in
 * `preferences-context.tsx` drives it, `api-client.ts` moves it in and out of
 * a repo, and the settings page reads it — but the rules about what a valid
 * set of preferences *is* live here, once, where they can be tested without
 * mounting anything.
 *
 * Two decisions shape everything below.
 *
 * The palette settings store what to HIDE rather than what to show. Storing
 * the enabled set would mean a record written today permanently pins the
 * palette as it is today: every emoji added later would arrive already
 * switched off for everyone holding a record, and switched off invisibly,
 * because nothing in the record says "this is a list from before that emoji
 * existed". Hiding is the smaller claim — it names exactly what somebody
 * objected to and says nothing about anything else — and the palette grew by
 * twenty-three glyphs in the same change that added this file, so this is not
 * a hypothetical.
 *
 * And every field is optional in the lexicon. An absent field means "no
 * opinion", which resolves to the default; it does not mean `false`. That is
 * what lets a record written by a build that had never heard of, say, the
 * swipe emoji round-trip through this build without acquiring opinions its
 * author never expressed.
 */

import { FLUSH_EMOJIS, type FlushEmoji } from './flush-emoji';
import {
  REACTION_EMOJIS,
  isOfferedReactionEmoji,
  type ReactionEmoji,
} from './reaction-emoji';
import { DEFAULT_THEME, type Theme } from './theme';
import { DEFAULT_SOUND } from './sound';

/** There is one of these records per repo and it always has this key. */
export const PREFERENCES_RKEY = 'self';

/**
 * Where the browser keeps its own copy.
 *
 * Named like the other keys this app writes (`theme`, `sound`,
 * `flushes-swipe-hint`). Not scoped to an account, matching `theme` and
 * `sound`, which it now carries: these are preferences about a browser as much
 * as about a person, and signing out is not a request to go back to light mode
 * with the sound on.
 */
export const PREFERENCES_STORAGE_KEY = 'flushes-preferences';

/** The swipe reactions this app shipped with, before they were a choice. */
export const DEFAULT_SWIPE_LEFT: ReactionEmoji = '🧻';
export const DEFAULT_SWIPE_RIGHT: ReactionEmoji = '🪠';

export interface Preferences {
  /** Glyphs to leave out of the flush composer's picker. */
  hiddenFlushEmojis: readonly string[];
  /** Glyphs to leave out of the reaction picker and dial. */
  hiddenReactionEmojis: readonly string[];
  /** Open the flush composer's picker somewhere different each time. */
  randomizeFlushEmoji: boolean;
  /** Open the reaction dial somewhere different each time. */
  randomizeReactionEmoji: boolean;
  swipeLeftEmoji: ReactionEmoji;
  swipeRightEmoji: ReactionEmoji;
  theme: Theme;
  sound: boolean;
  /**
   * When this was last changed, as an ISO datetime, or '' for a set of
   * preferences nobody has ever touched.
   *
   * The empty string is load-bearing rather than a null stand-in: it is what
   * makes the defaults lose every conflict against a real record, which is the
   * behaviour a second device needs on its first visit.
   */
  updatedAt: string;
}

/**
 * What somebody who has never opened /settings gets.
 *
 * Each of these is today's behaviour written down rather than a fresh opinion,
 * which is the property that matters: adding this file changed nothing for
 * anybody until they went and changed something. `randomizeFlushEmoji` is true
 * because the composer already starts somewhere different each open;
 * `randomizeReactionEmoji` is false because the reaction dial already opens on
 * 🚽 and turning that over for everyone is a decision for the person whose
 * dial it is.
 */
export const DEFAULT_PREFERENCES: Preferences = {
  hiddenFlushEmojis: [],
  hiddenReactionEmojis: [],
  randomizeFlushEmoji: true,
  randomizeReactionEmoji: false,
  swipeLeftEmoji: DEFAULT_SWIPE_LEFT,
  swipeRightEmoji: DEFAULT_SWIPE_RIGHT,
  theme: DEFAULT_THEME,
  sound: DEFAULT_SOUND === 'on',
  updatedAt: '',
};

/* --------------------------------------------------------------------------
   Reading untrusted values

   Everything below arrives from somewhere that cannot be trusted to have
   written what this build expects: a PDS record anyone can overwrite with
   `curl`, or a localStorage entry left by a previous version of this app. Each
   field is checked on its own and a bad one falls back to its default rather
   than condemning the record — half a set of preferences is still most of
   somebody's preferences, whereas dropping the record would silently discard
   the nine fields that were fine because the tenth was not.
   -------------------------------------------------------------------------- */

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * A hidden-emoji list, filtered to glyphs this build knows.
 *
 * Unknown strings are dropped rather than kept. They cannot hide anything —
 * nothing in the palette matches them — so keeping them would only let a
 * hostile or buggy writer push the array towards the lexicon's 256-item cap
 * with junk. Deduplicated for the same reason, and because the settings page
 * counts this array to say how many are switched off.
 */
function readHidden(value: unknown, allowed: ReadonlySet<string>): readonly string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry === 'string' && allowed.has(entry)) seen.add(entry);
  }
  return [...seen];
}

/**
 * A swipe emoji, narrowed against the *offered* set rather than the renderable
 * one.
 *
 * These two settings are a write path wearing a preference's clothes: whatever
 * is stored here is what a swipe posts as a brand new reaction. Validating them
 * permissively — the way a stored reaction on somebody else's flush is
 * validated — would leave anyone whose swipe was set to 🎉 or 💯 quietly
 * minting more of a glyph that has been retired from every picker, which is
 * precisely what retiring it was meant to stop. Falling back to the default
 * migrates them on the next read, with no write of our own.
 */
function readReaction(value: unknown, fallback: ReactionEmoji): ReactionEmoji {
  return typeof value === 'string' && isOfferedReactionEmoji(value)
    ? (value as ReactionEmoji)
    : fallback;
}

function readTheme(value: unknown): Theme {
  return value === 'light' || value === 'dark' ? value : DEFAULT_THEME;
}

/**
 * A datetime that a comparison can be trusted with, or ''.
 *
 * An unparseable `updatedAt` is treated as "never set" rather than kept as a
 * string, because the only thing this field is used for is deciding which of
 * two records is newer. A junk value that sorted above a real ISO date — which
 * plenty do, since this is a string comparison — would pin a device to
 * whatever it happened to be holding and reject every later change from
 * anywhere else.
 */
function readUpdatedAt(value: unknown): string {
  if (typeof value !== 'string' || value === '') return '';
  return Number.isNaN(new Date(value).getTime()) ? '' : value;
}

const FLUSH_EMOJI_SET: ReadonlySet<string> = new Set(FLUSH_EMOJIS);
const REACTION_EMOJI_SET: ReadonlySet<string> = new Set(REACTION_EMOJIS);

/**
 * Narrow anything into a usable set of preferences.
 *
 * Total by construction: there is no failure return, because there is nothing
 * a caller could usefully do with one that this does not already do better.
 * `null`, a string, a record from a future version of the lexicon — all of them
 * resolve to the defaults, field by field, and the `updatedAt` of '' that
 * comes with a body this could make nothing of is what stops it from then
 * winning a conflict against the real thing.
 */
export function parsePreferences(value: unknown): Preferences {
  if (typeof value !== 'object' || value === null) return DEFAULT_PREFERENCES;
  const body = value as Record<string, unknown>;

  return {
    hiddenFlushEmojis: readHidden(body.hiddenFlushEmojis, FLUSH_EMOJI_SET),
    hiddenReactionEmojis: readHidden(body.hiddenReactionEmojis, REACTION_EMOJI_SET),
    randomizeFlushEmoji: readBoolean(
      body.randomizeFlushEmoji,
      DEFAULT_PREFERENCES.randomizeFlushEmoji,
    ),
    randomizeReactionEmoji: readBoolean(
      body.randomizeReactionEmoji,
      DEFAULT_PREFERENCES.randomizeReactionEmoji,
    ),
    swipeLeftEmoji: readReaction(body.swipeLeftEmoji, DEFAULT_SWIPE_LEFT),
    swipeRightEmoji: readReaction(body.swipeRightEmoji, DEFAULT_SWIPE_RIGHT),
    theme: readTheme(body.theme),
    sound: readBoolean(body.sound, DEFAULT_PREFERENCES.sound),
    updatedAt: readUpdatedAt(body.updatedAt),
  };
}

/**
 * The record body to write, `$type` aside.
 *
 * Every field is sent every time, including the ones still at their default.
 * The alternative — omitting defaults to keep the record small — would make
 * "switched off" and "no opinion" the same bytes on the wire, so turning
 * `randomizeReactionEmoji` back off after enabling it would write a record
 * indistinguishable from never having chosen, and any future change to that
 * default would silently reopen the question for everyone who had answered it.
 */
export function preferencesToRecord(
  prefs: Preferences,
  updatedAt: string,
): Record<string, unknown> {
  return {
    hiddenFlushEmojis: [...prefs.hiddenFlushEmojis],
    hiddenReactionEmojis: [...prefs.hiddenReactionEmojis],
    randomizeFlushEmoji: prefs.randomizeFlushEmoji,
    randomizeReactionEmoji: prefs.randomizeReactionEmoji,
    swipeLeftEmoji: prefs.swipeLeftEmoji,
    swipeRightEmoji: prefs.swipeRightEmoji,
    theme: prefs.theme,
    sound: prefs.sound,
    updatedAt,
  };
}

/* --------------------------------------------------------------------------
   Applying them
   -------------------------------------------------------------------------- */

/**
 * The palette as this person's composer should show it.
 *
 * Never empty. Hiding every emoji is not reachable through the settings page —
 * it refuses to turn off the last one — but it is reachable by writing the
 * record with any other client, and the failure it would otherwise cause is a
 * composer with nothing in it and no way to post. Falling back to the whole
 * palette makes that state merely ineffective rather than a locked door.
 */
export function visibleFlushEmojis(prefs: Preferences): readonly FlushEmoji[] {
  if (prefs.hiddenFlushEmojis.length === 0) return FLUSH_EMOJIS;
  const hidden = new Set(prefs.hiddenFlushEmojis);
  const visible = FLUSH_EMOJIS.filter((emoji) => !hidden.has(emoji));
  return visible.length > 0 ? visible : FLUSH_EMOJIS;
}

/** The same, for the reaction picker and the dial. Never empty, same reason. */
export function visibleReactionEmojis(prefs: Preferences): readonly ReactionEmoji[] {
  if (prefs.hiddenReactionEmojis.length === 0) return REACTION_EMOJIS;
  const hidden = new Set(prefs.hiddenReactionEmojis);
  const visible = REACTION_EMOJIS.filter((emoji) => !hidden.has(emoji));
  return visible.length > 0 ? visible : REACTION_EMOJIS;
}

/**
 * Which of two sets of preferences to keep.
 *
 * Last write wins, on the client-declared `updatedAt`. That is the right
 * trade for this data and worth saying why: the alternative is merging field
 * by field, which needs a timestamp per field and would still guess wrong
 * about which of two conflicting palettes somebody meant. These are settings —
 * the cost of losing is re-flicking a switch, and the cost of a merge that
 * produced a third state neither device ever displayed is a person who cannot
 * tell what their settings are.
 *
 * Ties go to `a`, which the caller makes the local copy: two changes inside
 * the same millisecond are a change made here and an echo of it.
 */
export function newerPreferences(a: Preferences, b: Preferences): Preferences {
  return b.updatedAt > a.updatedAt ? b : a;
}

/**
 * Whether two sets differ in anything worth writing a record for.
 *
 * `updatedAt` is excluded on purpose: it changes on every save, so including
 * it would make every comparison report a difference and the sync would write
 * a record each time it looked at one.
 */
export function preferencesEqual(a: Preferences, b: Preferences): boolean {
  return (
    a.randomizeFlushEmoji === b.randomizeFlushEmoji &&
    a.randomizeReactionEmoji === b.randomizeReactionEmoji &&
    a.swipeLeftEmoji === b.swipeLeftEmoji &&
    a.swipeRightEmoji === b.swipeRightEmoji &&
    a.theme === b.theme &&
    a.sound === b.sound &&
    sameSet(a.hiddenFlushEmojis, b.hiddenFlushEmojis) &&
    sameSet(a.hiddenReactionEmojis, b.hiddenReactionEmojis)
  );
}

/** Order is not meaningful in the hidden lists, so it must not count here. */
function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const inA = new Set(a);
  return b.every((entry) => inA.has(entry));
}

/* --------------------------------------------------------------------------
   The browser's own copy

   Read before anything is on screen and written on every change, so that a
   signed-out visitor gets settings at all and a signed-in one does not have to
   wait for a round trip to their PDS before the app looks the way they left
   it. Every access is wrapped: storage throws in private mode in more than one
   browser, and a settings page that cannot render is much worse than one whose
   changes do not outlive the tab.
   -------------------------------------------------------------------------- */

export function readStoredPreferences(): Preferences {
  if (typeof window === 'undefined') return DEFAULT_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    return parsePreferences(JSON.parse(raw));
  } catch {
    // Unreadable, unparseable, or storage disabled. The defaults are a
    // complete answer and carry updatedAt: '', so a record from the PDS still
    // wins over them.
    return DEFAULT_PREFERENCES;
  }
}

export function writeStoredPreferences(prefs: Preferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify(preferencesToRecord(prefs, prefs.updatedAt)),
    );
  } catch {
    // Private mode: the choice just won't outlive the tab.
  }
}
