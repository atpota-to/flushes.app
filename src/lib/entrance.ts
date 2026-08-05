/**
 * The first-visit entrance.
 *
 * A door over the feed, once, ever. Everything here is the part that has to be
 * agreed on by three places that cannot import each other: the blocking script
 * in <head> (a string, so it gets the key interpolated), globals.css (which
 * paints the cover before React exists), and the component.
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
 */
export const ENTRANCE_PATH = '/';

export type DoorStyle = 'oak' | 'paint' | 'public';

export const DOOR_STYLES: readonly DoorStyle[] = ['oak', 'paint', 'public'];

/**
 * Which face ships.
 *
 * `paint` because it is the only one that is unmistakably this app's own door
 * — brand blue, the same sheen as every button — so the swing reads as one
 * object opening rather than two things being swapped. Override per visit with
 * `?door=oak` while this is on the testing deployment.
 */
export const DEFAULT_DOOR: DoorStyle = 'paint';

export function isDoorStyle(value: unknown): value is DoorStyle {
  return (
    typeof value === 'string' && (DOOR_STYLES as readonly string[]).includes(value)
  );
}

/** Decorations that can be stuck to the slab. See the component for what each is. */
export type Decoration = 'tape' | 'oos' | 'note';

const DECORATIONS: readonly Decoration[] = ['tape', 'oos', 'note'];

/**
 * Reads `?door=` and `?deco=` off the URL.
 *
 * These exist so the testing deployment can be sent round as three links
 * rather than three builds. Neither is persisted and neither is trusted: an
 * unrecognised value falls back rather than reaching a class name.
 */
export function readDoorOverrides(search: string): {
  style: DoorStyle;
  deco: Decoration[];
} {
  let style = DEFAULT_DOOR;
  let deco: Decoration[] = [];
  try {
    const params = new URLSearchParams(search);
    const wanted = params.get('door');
    if (isDoorStyle(wanted)) style = wanted;
    const stuck = params.get('deco');
    if (stuck) {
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
 * The same three conditions the blocking script checks, restated here because
 * the script cannot export anything: it runs as a string in <head> before any
 * module is evaluated. Keep the two in step — the script is in layout.tsx and
 * carries a pointer back to this comment.
 *
 * `?entrance=1` forces it open again, which is the only way to see it twice
 * without clearing storage and is the whole reason the testing deployment is
 * worth having.
 */
export function shouldShowEntrance(): boolean {
  if (typeof window === 'undefined') return false;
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

/** Remembers that the door has been opened. Safe where storage throws. */
export function markEntranceSeen(): void {
  try {
    window.localStorage.setItem(ENTRANCE_STORAGE_KEY, ENTRANCE_VERSION);
  } catch {
    // Nothing to do: the visitor sees it again, which is not a failure.
  }
}
