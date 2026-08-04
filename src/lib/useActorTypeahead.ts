'use client';

import { useCallback, useEffect, useState } from 'react';
import { fetchJson, isAbortError } from './fetch-json';

export type ActorSuggestion = {
  did: string;
  handle: string;
  displayName?: string;
  avatar?: string | null;
};

/** Under two characters the query matches most of the network; the list is noise. */
const MIN_QUERY = 2;
const DEBOUNCE_MS = 300;
const LIMIT = 5;

/** Stable identity, so a consumer can put the list in an effect's deps. */
const EMPTY: ActorSuggestion[] = [];

/** People type the @ out of habit; the directory does not want it. */
export const normalizeHandle = (value: string) => {
  const trimmed = value.trim();
  return trimmed.startsWith('@') ? trimmed.substring(1) : trimmed;
};

/**
 * Handle suggestions from Bluesky's public directory.
 *
 * The unauthenticated AppView, deliberately: the sign-in page needs this
 * before there is any session to authenticate with, and it is the same index
 * either way.
 *
 * The hook owns the network and whether the popup is showing. It does not own
 * which option is highlighted — that is a keyboard concern, and it belongs
 * beside the input that handles the arrow keys.
 */
export function useActorTypeahead(query: string) {
  const [suggestions, setSuggestions] = useState<ActorSuggestion[]>(EMPTY);
  const [loading, setLoading] = useState(false);

  // Whether the list has been put away. A flag rather than "the query it was
  // dismissed for": choosing a suggestion also *changes* the query, so any rule
  // that reopens on a changed query pops the list straight back up on the
  // handle the user just picked. Only a real edit clears this, which is why
  // reopen() is wired to the input's change handler and not to the value.
  const [dismissed, setDismissed] = useState(false);

  const term = normalizeHandle(query);
  const active = term.length >= MIN_QUERY;

  useEffect(() => {
    if (!active) {
      setSuggestions(EMPTY);
      setLoading(false);
      return;
    }

    // One controller per keystroke. Debouncing alone is not enough: it only
    // makes requests less often, and once two are in flight the slower one
    // still wins. Typing "da" then "dame" could leave "da"'s hits on screen.
    const controller = new AbortController();

    const timer = setTimeout(async () => {
      try {
        setLoading(true);

        const data = await fetchJson<{ actors?: ActorSuggestion[] }>(
          `https://public.api.bsky.app/xrpc/app.bsky.actor.searchActorsTypeahead?q=${encodeURIComponent(term)}&limit=${LIMIT}`,
          { signal: controller.signal },
        );

        if (Array.isArray(data.actors)) {
          setSuggestions(
            data.actors.map((actor) => ({
              did: actor.did,
              handle: actor.handle,
              displayName: actor.displayName,
              avatar: actor.avatar,
            })),
          );
        }
      } catch (err) {
        // A superseded keystroke is not a failure, and neither is a directory
        // that is briefly unreachable — the field still accepts a typed handle.
        if (isAbortError(err)) return;
        console.warn('Handle suggestions unavailable:', err);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      // Cancel the request too, not just the timer.
      controller.abort();
    };
  }, [term, active]);

  const dismiss = useCallback(() => setDismissed(true), []);
  const reopen = useCallback(() => setDismissed(false), []);

  return {
    // Never the previous query's hits: below the threshold the effect has
    // cleared them, and this keeps the render before it honest too.
    suggestions: active ? suggestions : EMPTY,
    loading,
    open: active && !dismissed,
    dismiss,
    reopen,
  };
}
