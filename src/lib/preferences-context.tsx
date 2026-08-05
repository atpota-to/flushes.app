'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from './auth-context';
import { useTheme } from './theme-context';
import { useSound } from './sound-context';
import { SCOPE_UPGRADE_REQUIRED } from './scope-error';
import {
  DEFAULT_PREFERENCES,
  newerPreferences,
  preferencesEqual,
  readStoredPreferences,
  visibleFlushEmojis,
  visibleReactionEmojis,
  writeStoredPreferences,
  type Preferences,
} from './preferences';
import type { FlushEmoji } from './flush-emoji';
import type { ReactionEmoji } from './reaction-emoji';

/**
 * Where a setting stands with the copy in the user's repo.
 *
 *   local     nobody is signed in, so there is nothing to sync with and
 *             nothing wrong — this is the ordinary state for a visitor
 *   syncing   a read or a write is in flight
 *   synced    the repo agrees with what is on screen
 *   upgrade   the session predates `repo:im.flushing.preferences` and cannot
 *             write it; settings still work, they just stay on this device
 *   error     something else went wrong; same practical outcome
 */
export type SyncState = 'local' | 'syncing' | 'synced' | 'upgrade' | 'error';

interface PreferencesContextType {
  preferences: Preferences;
  /** Change one or more settings. Applies at once; syncs when it can. */
  update: (patch: Partial<Preferences>) => void;
  /** Put everything back to how it ships. */
  reset: () => void;
  syncState: SyncState;
  /** The flush palette with the hidden ones removed. Never empty. */
  flushEmojis: readonly FlushEmoji[];
  /** The reaction palette with the hidden ones removed. Never empty. */
  reactionEmojis: readonly ReactionEmoji[];
}

const PreferencesContext = createContext<PreferencesContextType>({
  preferences: DEFAULT_PREFERENCES,
  update: () => {},
  reset: () => {},
  syncState: 'local',
  flushEmojis: visibleFlushEmojis(DEFAULT_PREFERENCES),
  reactionEmojis: visibleReactionEmojis(DEFAULT_PREFERENCES),
});

/**
 * How long a burst of changes is allowed to settle before it is published.
 *
 * The emoji grids in /settings are the reason there is a delay at all: pruning
 * a palette is thirty taps, not one, and a write per tap would be thirty
 * putRecords against somebody's PDS to arrive at one record. Long enough to
 * coalesce a run of them, short enough that closing the tab shortly after the
 * last tap still catches it.
 */
const SYNC_DEBOUNCE_MS = 1200;

/**
 * Settings, and the machinery that makes them the same on your other device.
 *
 * Three copies of the truth exist and they are not equal partners:
 *
 *   1. React state, here. What the app renders from, always.
 *   2. `localStorage`. Written on every change, read on mount. This is what
 *      makes settings work for a signed-out visitor and what stops a signed-in
 *      one from watching the app rearrange itself a round trip after it loads.
 *   3. The `im.flushing.preferences` record. Read once when a session appears,
 *      written (debounced) on change. The only copy that crosses to another
 *      device.
 *
 * Local always wins on speed and the record always wins on age: a change
 * applies immediately and is published afterwards, and a record newer than what
 * this browser has stored replaces it on arrival. The one thing this
 * deliberately does not do is merge — see `newerPreferences`.
 *
 * Theme and sound are folded in rather than reimplemented. They already have
 * providers, storage keys and a blocking script that reads the theme before
 * first paint, and all of that keeps working untouched; this provider sits
 * inside them and bridges in both directions, so the toggles in the navigation
 * bar sync without knowing this file exists. That is why it must be mounted
 * *under* ThemeProvider and SoundProvider in the layout.
 */
export function PreferencesProvider({ children }: { children: ReactNode }) {
  const { session, isAuthenticated } = useAuth();
  const { theme, setTheme } = useTheme();
  const { enabled: soundEnabled, setEnabled: setSoundEnabled } = useSound();

  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [syncState, setSyncState] = useState<SyncState>('local');

  /**
   * The current settings, readable outside a render.
   *
   * Everything below computes the next set of preferences *before* calling
   * `setPreferences`, rather than inside an updater function. Updaters run
   * during the render phase, and three of the things that happen on a change —
   * writing localStorage, scheduling a network write, and pushing the theme
   * into another provider — are side effects that must not. Calling another
   * component's setState from inside one is the "Cannot update a component
   * while rendering a different component" warning, and under StrictMode's
   * double invocation it would do all three twice.
   */
  const prefsRef = useRef(preferences);
  prefsRef.current = preferences;

  /** The last thing published, so an unchanged record is never rewritten. */
  const publishedRef = useRef<Preferences | null>(null);
  const timerRef = useRef<number | null>(null);

  /* ----------------------------------------------------------------------
     Publishing
     ---------------------------------------------------------------------- */

  const commitLocal = useCallback((next: Preferences) => {
    prefsRef.current = next;
    setPreferences(next);
    writeStoredPreferences(next);
  }, []);

  const publish = useCallback(
    async (next: Preferences) => {
      if (!session) return;
      if (publishedRef.current && preferencesEqual(publishedRef.current, next)) return;

      setSyncState('syncing');
      try {
        const { writePreferences } = await import('./api-client');
        const updatedAt = await writePreferences(session, next);
        publishedRef.current = next;
        // Adopt the timestamp the record actually carries — see
        // `writePreferences`. Skipped if the settings moved on while the write
        // was in flight, so a change made mid-request is not backdated to
        // before it happened and then lost to the next device's comparison.
        if (preferencesEqual(prefsRef.current, next)) {
          commitLocal({ ...prefsRef.current, updatedAt });
        }
        setSyncState('synced');
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        setSyncState(message === SCOPE_UPGRADE_REQUIRED ? 'upgrade' : 'error');
      }
    },
    [commitLocal, session],
  );

  /** Debounced publish. Every change goes through here. */
  const schedulePublish = useCallback(
    (next: Preferences) => {
      if (!session) return;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        void publish(next);
      }, SYNC_DEBOUNCE_MS);
    },
    [publish, session],
  );

  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const update = useCallback(
    (patch: Partial<Preferences>) => {
      const current = prefsRef.current;
      const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
      commitLocal(next);
      schedulePublish(next);
      // Theme and sound live in their own providers, so a change to either has
      // to be handed on or it would be recorded and never applied. The bridge
      // below sees them already in agreement with `next` and does nothing.
      if (patch.theme !== undefined && patch.theme !== current.theme) {
        setTheme(patch.theme);
      }
      if (patch.sound !== undefined && patch.sound !== current.sound) {
        setSoundEnabled(patch.sound);
      }
    },
    [commitLocal, schedulePublish, setSoundEnabled, setTheme],
  );

  const reset = useCallback(() => {
    update({ ...DEFAULT_PREFERENCES });
  }, [update]);

  /* ----------------------------------------------------------------------
     Mount
     ---------------------------------------------------------------------- */

  /**
   * Whether the stored copy has been adopted and the other two providers have
   * had their own mount effects.
   *
   * Both halves of that matter and the ordering is the reason. `localStorage`
   * is not readable while the server renders, so state cannot be seeded from
   * it without the first client render disagreeing with the markup it is
   * hydrating. And effects run child-first, so this provider's mount effect
   * runs *before* ThemeProvider's — which means `theme` is still the default
   * here, not what that provider is about to read from its own key. Setting
   * this flag schedules a re-render, and by the commit that follows, both of
   * those have happened and the bridge below can trust what it is comparing.
   */
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Theme and sound are deliberately not pushed from the stored copy here.
    // Their own providers read their own keys moments later and would overwrite
    // anything set now; the bridge is what reconciles the two, once, on the
    // first commit where both are known.
    const stored = readStoredPreferences();
    prefsRef.current = stored;
    setPreferences(stored);
    setReady(true);
  }, []);

  /* ----------------------------------------------------------------------
     Reading the repo

     Once per session. A settings record changes when a person changes it, so
     there is nothing here worth polling for; the case this covers is opening
     the app on a device that has never seen these settings, or has seen an
     older version of them.
     ---------------------------------------------------------------------- */

  const loadedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!ready) return;

    if (!session || !isAuthenticated) {
      setSyncState('local');
      loadedForRef.current = null;
      publishedRef.current = null;
      return;
    }
    if (loadedForRef.current === session.sub) return;
    loadedForRef.current = session.sub;

    let cancelled = false;
    setSyncState('syncing');

    void (async () => {
      try {
        // Ask what this session is actually allowed to do before doing it.
        //
        // A session carries the grant it was issued, so every session older
        // than the day `repo:im.flushing.preferences` joined SCOPE cannot write
        // the record. Without this check the only way anybody discovered that
        // was to change a setting and watch the save fail, which put the
        // explanation after the mistake rather than before it. Asking costs one
        // local read of the token the client is already holding.
        //
        // A failure here is not treated as "no grant": `getTokenInfo` can throw
        // for reasons that have nothing to do with scope, and claiming somebody
        // needs to reconnect when they do not is worse than finding out at the
        // write, which still handles the refusal properly.
        const { grantsCollection, PREFERENCES_NSID } = await import('./oauth/scopes');
        try {
          const { scope } = await session.getTokenInfo();
          if (cancelled) return;
          if (typeof scope === 'string' && !grantsCollection(scope, PREFERENCES_NSID)) {
            setSyncState('upgrade');
            return;
          }
        } catch (error) {
          console.warn('Could not read the session scope:', error);
        }

        const { readPreferences } = await import('./api-client');
        const remote = await readPreferences(session);
        if (cancelled) return;

        if (!remote) {
          // Nothing published yet. Whatever this browser holds becomes the
          // first record — but only if it is a real choice: publishing
          // untouched defaults would put a record in somebody's repo for
          // having visited, which is not something to write to a person's
          // permanent storage on their behalf.
          if (prefsRef.current.updatedAt !== '') schedulePublish(prefsRef.current);
          setSyncState('synced');
          return;
        }

        publishedRef.current = remote;
        const current = prefsRef.current;
        const winner = newerPreferences(current, remote);

        if (winner === current) {
          // Ours is newer: the repo is behind and needs catching up.
          if (!preferencesEqual(current, remote)) schedulePublish(current);
        } else {
          commitLocal(winner);
          setTheme(winner.theme);
          setSoundEnabled(winner.sound);
        }
        setSyncState('synced');
      } catch {
        if (!cancelled) setSyncState('error');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    ready,
    session,
    isAuthenticated,
    commitLocal,
    schedulePublish,
    setSoundEnabled,
    setTheme,
  ]);

  /* ----------------------------------------------------------------------
     The bridge back

     The theme and sound toggles in the navigation bar have been there far
     longer than this file and go straight to their own providers. Watching
     those providers is what makes those two controls sync like everything on
     the settings page, without either of them having to know this exists.

     It also settles the one disagreement that survives a page load: the theme
     key and this module's own copy are written at different times by different
     code, and whichever the live provider holds is the one the user is
     actually looking at, so that is the one that wins.
     ---------------------------------------------------------------------- */

  useEffect(() => {
    if (!ready) return;
    const current = prefsRef.current;
    if (current.theme === theme && current.sound === soundEnabled) return;

    const next = {
      ...current,
      theme,
      sound: soundEnabled,
      updatedAt: new Date().toISOString(),
    };
    commitLocal(next);
    schedulePublish(next);
  }, [ready, theme, soundEnabled, commitLocal, schedulePublish]);

  const value = useMemo<PreferencesContextType>(
    () => ({
      preferences,
      update,
      reset,
      syncState,
      flushEmojis: visibleFlushEmojis(preferences),
      reactionEmojis: visibleReactionEmojis(preferences),
    }),
    [preferences, update, reset, syncState],
  );

  return (
    <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>
  );
}

export function usePreferences() {
  return useContext(PreferencesContext);
}
