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
 * The one route the entrance is allowed to cover.
 *
 * A door is the front of a building, not the front of every room in it — a
 * visitor arriving on a shared flush permalink clicked that link to read that
 * flush, and putting a door in front of it would be an obstacle rather than a
 * welcome. First-time visitors who land deep get the entrance the next time
 * they come to the top, which is the right trade.
 *
 * The one exception is a closed door: see `isClosed` below.
 */
export const ENTRANCE_PATH = '/';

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
   * Barrier tape, a sign, and a door that does not open when you knock.
   *
   * Soft: the visitor can still let themselves in — a second knock puts a way
   * through under the sign — but they have to mean it, and they have read the
   * sign by the time they do. A hard gate belongs at the edge, not in a
   * component that ships to the browser and can be deleted from the console.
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
export function readDoorOverrides(search: string): {
  style: DoorStyle | null;
  deco: Decoration[] | null;
} {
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
  try {
    if (new URLSearchParams(window.location.search).get('entrance') === '1') {
      return true;
    }
    if (window.location.pathname !== ENTRANCE_PATH) return false;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
    if (closed) return true;
    return window.localStorage.getItem(ENTRANCE_STORAGE_KEY) !== ENTRANCE_VERSION;
  } catch {
    /* Private mode, or storage disabled. Somebody who cannot be remembered
       should not be met by the same door on every single visit. */
    return false;
  }
}

/** Remembers that the door has been opened. Safe where storage throws. */
export function markEntranceSeen(): void {
  try {
    window.localStorage.setItem(ENTRANCE_STORAGE_KEY, ENTRANCE_VERSION);
  } catch {
    // Nothing to do: the visitor sees it again, which is not a failure.
  }
}
