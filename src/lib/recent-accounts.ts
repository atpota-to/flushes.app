/**
 * Which accounts have signed in on this browser, so signing back in is a tap.
 *
 * Sessions do not last forever. A refresh token is revoked, or expires, or the
 * OAuth store is cleared by a browser being tidy about site data — and the
 * person who was signed in a minute ago is on /login being asked, again, for
 * the handle they can never quite remember the shape of. That is the case this
 * exists for: the app already knows exactly who has used it here, and throwing
 * that away means everybody types their handle out from scratch every time a
 * token dies.
 *
 * What it is not is a session store. Nothing here is a credential and nothing
 * here signs anybody in: an entry is a DID and a handle, and tapping one starts
 * the ordinary OAuth redirect to that account's own server, which still asks
 * whatever it asks. Losing this list costs a few seconds of typing. Someone
 * else reading it learns which handles have used this browser — which is why
 * every row on the login page has a way to forget it, and why nothing more
 * than the handle is kept.
 *
 * Deliberately a leaf, on the model of `preferences.ts`: no React, no DOM
 * beyond `localStorage` behind a guard, and nothing from the AT Protocol SDK.
 * The rules about what a valid entry *is* live here, once, where they can be
 * tested without mounting anything.
 */

/**
 * Where the browser keeps the list.
 *
 * Named like the other keys this app writes (`flushes-preferences`, `theme`,
 * `sound`). Not scoped to an account, because the question it answers is about
 * this browser rather than about any one person using it.
 */
export const RECENT_ACCOUNTS_STORAGE_KEY = 'flushes-recent-accounts';

/**
 * How many to keep.
 *
 * Small on purpose. The list sits above the handle field on the login page, and
 * past about five rows it stops being a shortcut and becomes a second thing to
 * read before you can get to the first one. Five also covers the real shapes:
 * one account, or one plus an alt, or a shared laptop with a household on it.
 */
export const MAX_RECENT_ACCOUNTS = 5;

/** The profile route's own cap, echoed so a junk entry can't grow unbounded. */
const MAX_DID_LENGTH = 256;

/** A handle is a domain name, and that is the longest a domain name gets. */
const MAX_HANDLE_LENGTH = 253;

export interface RecentAccount {
  /** The account. What sign-in is actually started with. */
  did: string;
  /** What the row says. Lowercased, since that is the canonical form. */
  handle: string;
  /**
   * When this account was last seen signed in here, as an ISO datetime, or ''
   * for an entry stored before this field meant anything.
   *
   * Only ever used to order the list, which is why '' is allowed to stand
   * rather than being invented: an entry with no usable timestamp sorts to the
   * bottom, where an entry nobody can date belongs.
   */
  lastUsedAt: string;
}

/* --------------------------------------------------------------------------
   Reading untrusted values

   `localStorage` is a text field anyone with the console open can write, and
   it also holds whatever a previous version of this app left there. Both
   fields are checked on their own and a bad entry is dropped whole — unlike
   preferences, where half a record is still most of somebody's settings, half
   an account is not an account.
   -------------------------------------------------------------------------- */

function readDid(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (!value.startsWith('did:') || value.length > MAX_DID_LENGTH) return null;
  return value;
}

/**
 * A handle, or null.
 *
 * The syntax is the AT Protocol's, not a guess: handles are domain names, so
 * ASCII letters, digits, hyphens and dots, at least two segments, normalised to
 * lowercase — anything international arrives already punycoded. Being strict
 * here is what stops a hand-written entry from putting an arbitrary string on
 * the login page under an @, which React would escape but which would still be
 * a stranger's words on our sign-in screen.
 */
function readHandle(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const handle = value.trim().toLowerCase();
  if (!handle || handle.length > MAX_HANDLE_LENGTH) return null;
  if (!handle.includes('.')) return null;
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(handle)) {
    return null;
  }
  return handle;
}

/**
 * A datetime a comparison can be trusted with, or ''.
 *
 * The same rule `preferences.ts` applies to `updatedAt`, for the same reason:
 * the only thing this field does is decide which of two entries is newer, and
 * plenty of junk strings sort above a real ISO date. One that cannot be parsed
 * is treated as "never", not kept.
 */
function readTimestamp(value: unknown): string {
  if (typeof value !== 'string' || value === '') return '';
  return Number.isNaN(new Date(value).getTime()) ? '' : value;
}

/**
 * Newest first.
 *
 * `sort` is stable, so entries sharing a timestamp — or sharing the absence of
 * one — keep the order they were stored in rather than shuffling on each read.
 */
function byMostRecent(accounts: RecentAccount[]): RecentAccount[] {
  return [...accounts].sort((a, b) => {
    if (a.lastUsedAt === b.lastUsedAt) return 0;
    return a.lastUsedAt < b.lastUsedAt ? 1 : -1;
  });
}

/**
 * Narrow anything into a usable list.
 *
 * Total by construction: `null`, a string, an object, an array of nonsense —
 * all of them are an empty list, which is exactly the state of a browser that
 * has never signed anybody in and needs no special handling anywhere else.
 * Duplicate DIDs collapse to the first survivor, so a list that was written
 * twice cannot show the same account twice.
 */
export function parseRecentAccounts(value: unknown): RecentAccount[] {
  if (!Array.isArray(value)) return [];

  const seen = new Set<string>();
  const accounts: RecentAccount[] = [];

  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const row = entry as Record<string, unknown>;

    const did = readDid(row.did);
    const handle = readHandle(row.handle);
    if (!did || !handle || seen.has(did)) continue;

    seen.add(did);
    accounts.push({ did, handle, lastUsedAt: readTimestamp(row.lastUsedAt) });
  }

  return byMostRecent(accounts).slice(0, MAX_RECENT_ACCOUNTS);
}

/* --------------------------------------------------------------------------
   Changing the list

   Pure, and each returns a new list rather than editing one: the login page
   renders from React state and needs a new array to notice a change, and the
   storage wrappers below are then the only place a write can happen.
   -------------------------------------------------------------------------- */

/**
 * Put an account at the front, or move it there.
 *
 * Keyed on the DID, which is the account. Signing in under a handle somebody
 * changed last week must update the row rather than add a second one beside
 * it, and it is the DID that says those two rows are the same person.
 *
 * An entry this cannot validate leaves the list alone. The alternative — a row
 * that renders as `@undefined` and signs nobody in — is worse than a login page
 * with no shortcut on it.
 */
export function addRecentAccount(
  accounts: readonly RecentAccount[],
  account: { did: string; handle: string },
  now: string,
): RecentAccount[] {
  const did = readDid(account.did);
  const handle = readHandle(account.handle);
  if (!did || !handle) return [...accounts];

  const rest = accounts.filter((entry) => entry.did !== did);
  return [{ did, handle, lastUsedAt: readTimestamp(now) }, ...rest].slice(
    0,
    MAX_RECENT_ACCOUNTS,
  );
}

/** Drop one account. Unknown DIDs are not an error; the list is already right. */
export function removeRecentAccount(
  accounts: readonly RecentAccount[],
  did: string,
): RecentAccount[] {
  return accounts.filter((entry) => entry.did !== did);
}

/**
 * Take fresher handles for accounts already in the list.
 *
 * A stored handle is a snapshot of who somebody was the last time they signed
 * in here, and handles move. The row would still work — sign-in goes by DID —
 * but it would be labelled with a name its owner has left behind, and the
 * login page has the current one in hand anyway, since the same lookup that
 * fetches avatars for these rows answers with handles too.
 *
 * Order and timestamps are untouched. This is a correction to what a row says,
 * not a use of the account, and promoting somebody up the list because their
 * avatar loaded would be a lie about which account was used last.
 */
export function updateRecentHandles(
  accounts: readonly RecentAccount[],
  fresh: ReadonlyMap<string, string>,
): RecentAccount[] {
  return accounts.map((entry) => {
    const handle = readHandle(fresh.get(entry.did));
    return handle && handle !== entry.handle ? { ...entry, handle } : entry;
  });
}

/* --------------------------------------------------------------------------
   The browser's own copy

   Every access is wrapped: `localStorage` throws in private mode in more than
   one browser, and a login page that cannot render is very much worse than one
   with no shortcuts on it.
   -------------------------------------------------------------------------- */

export function readRecentAccounts(): RecentAccount[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_ACCOUNTS_STORAGE_KEY);
    if (!raw) return [];
    return parseRecentAccounts(JSON.parse(raw));
  } catch {
    // Unreadable, unparseable, or storage disabled. An empty list is a
    // complete answer: the handle field below still works.
    return [];
  }
}

function writeRecentAccounts(accounts: readonly RecentAccount[]): RecentAccount[] {
  if (typeof window === 'undefined') return [...accounts];
  try {
    if (accounts.length === 0) {
      // Removed rather than left as `[]`, so forgetting the last account
      // leaves nothing behind about who used this browser.
      window.localStorage.removeItem(RECENT_ACCOUNTS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        RECENT_ACCOUNTS_STORAGE_KEY,
        JSON.stringify(accounts),
      );
    }
  } catch {
    // Private mode: the shortcut just won't outlive the tab.
  }
  return [...accounts];
}

/*
 * The three actions, each a read-modify-write.
 *
 * Re-reading rather than trusting a list held in state is what keeps two tabs
 * from clobbering each other: forgetting an account in one tab while another
 * has the login page open should not be undone by the second tab's next write.
 * Each returns the list it stored, so a caller can render it without reading
 * back.
 */

/** Called when a session is confirmed — see the note in `auth-context`. */
export function rememberRecentAccount(did: string, handle: string): RecentAccount[] {
  return writeRecentAccounts(
    addRecentAccount(readRecentAccounts(), { did, handle }, new Date().toISOString()),
  );
}

/** The ✕ on a row. */
export function forgetRecentAccount(did: string): RecentAccount[] {
  return writeRecentAccounts(removeRecentAccount(readRecentAccounts(), did));
}

/** Handles learned while fetching avatars for the rows. */
export function refreshRecentHandles(fresh: ReadonlyMap<string, string>): RecentAccount[] {
  return writeRecentAccounts(updateRecentHandles(readRecentAccounts(), fresh));
}
