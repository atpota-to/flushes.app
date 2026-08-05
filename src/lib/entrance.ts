/**
 * The first-visit entrance.
 *
 * A door over the feed. What it looks like, whether it opens, and what is
 * taped to it are all published from the site account's repo rather than
 * compiled in, so they change without a deploy — see `im.flushing.entrance`.
 *
 * Everything in the first half of this file has to be agreed on by three
 * places that cannot import each other: the blocking script in <head> (a
 * string, so it gets the key interpolated), globals.css (which paints the
 * cover before React exists), and the component.
 */

/** Where "you have already been let in" is remembered. */
export const ENTRANCE_STORAGE_KEY = 'flushes-entrance-seen';

/**
 * Bumped when the entrance changes enough to be worth showing again.
 *
 * The stored value is this string rather than `true`, so raising it re-opens
 * the door for everybody exactly once. Do not raise it for a colour change.
 */
export const ENTRANCE_VERSION = '1';

/**
 * The cookie that lets the person who closed the site back into it.
 *
 * Set from /admin, read by the middleware, and deliberately not a secret: the
 * gate exists to turn ordinary visitors away, and anybody who can read this
 * constant out of a bundle and set a cookie by hand was never who it was for.
 */
export const ENTRANCE_BYPASS_COOKIE = 'flushes-doorkey';

/**
 * The one route the entrance is allowed to cover when the site is open.
 *
 * A door is the front of a building, not the front of every room in it — a
 * visitor arriving on a shared flush permalink clicked that link to read that
 * flush, and putting a door in front of it would be an obstacle rather than a
 * welcome. First-time visitors who land deep get the entrance the next time
 * they come to the top, which is the right trade.
 *
 * A closed door ignores this entirely and covers everything. A welcome is a
 * thing you show at the front; a locked door is a property of the building.
 */
export const ENTRANCE_PATH = '/';

/**
 * Where the middleware sends everything while the site is shut.
 *
 * The page there renders the door itself, so the copy of Entrance that the
 * root layout mounts on every page has to stand down when it is looking at
 * this route — otherwise the closed page carries two doors, one on top of the
 * other, and the knock lands on whichever won the stacking context.
 */
export const ENTRANCE_CLOSED_PATH = '/closed';

export type DoorStyle = 'oak' | 'paint' | 'public';

export const DOOR_STYLES: readonly DoorStyle[] = ['oak', 'paint', 'public'];

export const DOOR_LABELS: Record<DoorStyle, string> = {
  oak: 'Oak',
  paint: 'Painted',
  public: 'Public',
};

export function isDoorStyle(value: unknown): value is DoorStyle {
  return (
    typeof value === 'string' && (DOOR_STYLES as readonly string[]).includes(value)
  );
}

/** Decorations that can be stuck to the slab. */
export type Decoration = 'tape' | 'oos' | 'note';

const DECORATIONS: readonly Decoration[] = ['tape', 'oos', 'note'];

/* ==========================================================================
   The published settings
   ========================================================================== */

/** One record, rkey `self`, in the site account's repo. */
export interface EntranceConfig {
  door: DoorStyle;
  /**
   * Barrier tape, a sign, and no way in.
   *
   * A gate rather than a mood. It applies on every route, ignores whether the
   * visitor has been here before, ignores reduced motion, and has no button
   * underneath it — knocking gets a refusal and that is all.
   *
   * The part that makes it real is not in the browser. `middleware.ts` rewrites
   * every page request to /closed while this is set, so the feed's markup is
   * never sent; the component is the second layer, for a client-side navigation
   * the middleware has already answered. Somebody determined can still reach
   * the data — it is a public API over a public firehose, and always was — but
   * they will have to want to.
   */
  closed: boolean;
  closedTitle: string;
  closedNote: string;
  /** at-uri of the note taped to the door, or null for none. */
  noteUri: string | null;
  updatedAt: string;
}

export interface UpdateNoteItem {
  lead: string;
  body: string;
}

export interface UpdateNote {
  uri: string;
  version: string;
  title: string;
  items: UpdateNoteItem[];
  createdAt: string;
}

/** Config plus the note it points at, which is what every consumer wants. */
export interface EntranceSnapshot {
  config: EntranceConfig;
  note: UpdateNote | null;
}

/**
 * What the site shows when nothing has been published, the record is
 * unreadable, or the build could not reach the PDS.
 *
 * `public` because it is the only face that carries the mark, the roll and the
 * occupancy bolt, so an unconfigured deployment still looks like a decision.
 * Not closed, because a settings read that failed must never be the reason
 * nobody can get in.
 */
export const DEFAULT_CONFIG: EntranceConfig = {
  door: 'public',
  closed: false,
  closedTitle: 'Come back later',
  closedNote: 'the plumbing, not the protocol',
  noteUri: null,
  updatedAt: '1970-01-01T00:00:00.000Z',
};

export const DEFAULT_SNAPSHOT: EntranceSnapshot = {
  config: DEFAULT_CONFIG,
  note: null,
};

function str(value: unknown, fallback: string, max = 400): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, max);
}

/**
 * Narrow a record body to a config.
 *
 * Nothing enforces a lexicon on the way out of a PDS, and this record decides
 * whether anybody can read the site, so every field falls back rather than
 * throwing. A malformed record is an open door with a default face — the
 * failure mode that leaves the site usable.
 */
export function parseEntranceConfig(value: unknown): EntranceConfig {
  if (typeof value !== 'object' || value === null) return DEFAULT_CONFIG;
  const raw = value as Record<string, unknown>;
  return {
    door: isDoorStyle(raw.door) ? raw.door : DEFAULT_CONFIG.door,
    closed: raw.closed === true,
    closedTitle: str(raw.closedTitle, DEFAULT_CONFIG.closedTitle, 60),
    closedNote: str(raw.closedNote, DEFAULT_CONFIG.closedNote, 120),
    noteUri:
      typeof raw.noteUri === 'string' && raw.noteUri.startsWith('at://')
        ? raw.noteUri
        : null,
    updatedAt: str(raw.updatedAt, DEFAULT_CONFIG.updatedAt, 40),
  };
}

export function parseUpdateNote(uri: string, value: unknown): UpdateNote | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  const title = str(raw.title, '', 80);
  if (!title) return null;

  const items: UpdateNoteItem[] = [];
  if (Array.isArray(raw.items)) {
    for (const entry of raw.items.slice(0, 8)) {
      if (typeof entry !== 'object' || entry === null) continue;
      const item = entry as Record<string, unknown>;
      const lead = str(item.lead, '', 80);
      const body = str(item.body, '', 300);
      if (!lead && !body) continue;
      items.push({ lead, body });
    }
  }
  if (!items.length) return null;

  return {
    uri,
    version: str(raw.version, '', 24),
    title,
    items,
    createdAt: str(raw.createdAt, DEFAULT_CONFIG.updatedAt, 40),
  };
}

/** Which of two snapshots is the one to show. Newer `updatedAt` wins. */
export function isNewer(candidate: EntranceConfig, current: EntranceConfig): boolean {
  const a = Date.parse(candidate.updatedAt);
  const b = Date.parse(current.updatedAt);
  if (Number.isNaN(a)) return false;
  if (Number.isNaN(b)) return true;
  return a > b;
}

/** Which decorations a config implies. The note only appears if there is one. */
export function decorationsFor(snapshot: EntranceSnapshot): Decoration[] {
  const stuck: Decoration[] = [];
  if (snapshot.config.closed) stuck.push('tape', 'oos');
  if (snapshot.note) stuck.push('note');
  return stuck;
}

/* ==========================================================================
   Per-visit overrides
   ========================================================================== */

/**
 * Reads `?door=` and `?deco=` off the URL.
 *
 * These exist so a change can be looked at before it is published — send the
 * link round, not three builds. Neither is persisted and neither is trusted:
 * an unrecognised value falls back rather than reaching a class name.
 */
export function readDoorOverrides(
  search: string,
  closed = false,
): {
  style: DoorStyle | null;
  deco: Decoration[] | null;
} {
  /* Not while the site is shut. `?deco=` replaces the list outright, so an
     empty one would take the tape and the sign off a door that is supposed to
     be carrying them — a bypass of the message, if not of the lock. */
  if (closed) return { style: null, deco: null };
  let style: DoorStyle | null = null;
  let deco: Decoration[] | null = null;
  try {
    const params = new URLSearchParams(search);
    const wanted = params.get('door');
    if (isDoorStyle(wanted)) style = wanted;
    const stuck = params.get('deco');
    if (stuck !== null) {
      deco = stuck
        .split(',')
        .map((part) => part.trim())
        .filter((part): part is Decoration =>
          (DECORATIONS as readonly string[]).includes(part),
        );
    }
  } catch {
    // A malformed query string is not a reason to skip the entrance.
  }
  return { style, deco };
}

/**
 * Whether this visit gets the door, from the client only.
 *
 * The same conditions the blocking script checks, restated here because the
 * script cannot export anything: it runs as a string in <head> before any
 * module is evaluated. Keep the two in step — the script is in layout.tsx and
 * carries a pointer back to this comment.
 *
 * A closed door ignores the once-ever flag, and that is the whole difference
 * between an entrance and a gate: a welcome is shown once, a "we are shut"
 * sign is shown every time until it comes down.
 *
 * `?entrance=1` forces it open again, which is the only way to see it twice
 * without clearing storage.
 */
export function shouldShowEntrance(closed: boolean): boolean {
  if (typeof window === 'undefined') return false;

  /* A closed door answers first and answers everything. Not the path, because
     the gate is on the building rather than the front step. Not the seen flag,
     because that remembers a welcome and this is not one. Not reduced motion
     either: that setting asks for less movement, not for the lock to come off,
     and a door that never opens has no sequence to run. */
  if (closed) return !hasDoorkey();

  try {
    if (new URLSearchParams(window.location.search).get('entrance') === '1') {
      return true;
    }
    if (window.location.pathname !== ENTRANCE_PATH) return false;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
    return window.localStorage.getItem(ENTRANCE_STORAGE_KEY) !== ENTRANCE_VERSION;
  } catch {
    /* Private mode, or storage disabled. Somebody who cannot be remembered
       should not be met by the same door on every single visit. */
    return false;
  }
}

/** Whether this browser is carrying the doorkey. */
export function hasDoorkey(): boolean {
  if (typeof document === 'undefined') return false;
  return document.cookie
    .split(';')
    .some((part) => part.trim() === `${ENTRANCE_BYPASS_COOKIE}=1`);
}

/**
 * Take or drop the doorkey.
 *
 * A day, because a gate somebody forgot they were holding a key to is a gate
 * they will swear is broken.
 */
export function setDoorkey(held: boolean): void {
  if (typeof document === 'undefined') return;
  document.cookie = held
    ? `${ENTRANCE_BYPASS_COOKIE}=1; path=/; max-age=86400; samesite=lax`
    : `${ENTRANCE_BYPASS_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Remembers that the door has been opened. Safe where storage throws. */
export function markEntranceSeen(): void {
  try {
    window.localStorage.setItem(ENTRANCE_STORAGE_KEY, ENTRANCE_VERSION);
  } catch {
    // Nothing to do: the visitor sees it again, which is not a failure.
  }
}
