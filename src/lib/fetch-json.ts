/**
 * The one place this app talks to HTTP.
 *
 * Every page used to hand-roll its own fetch: the same four no-store headers
 * pasted at four call sites, `response.ok` checked (or not) in slightly
 * different ways, and no cancellation anywhere in the codebase — a repo-wide
 * grep for AbortController returned zero hits. React 18 no longer warns about
 * setState after unmount, so that was invisible, but the ordering races were
 * real: typing "da" then "dame" in the profile search could land the slower
 * response last and show the wrong profile, and double-clicking Refresh
 * interleaved two feed responses.
 *
 * `useJsonQuery` below is the hook version: it owns an AbortController per
 * request, aborts the in-flight one when its inputs change or the component
 * unmounts, and ignores any response that arrives after an abort.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export type FetchJsonOptions = {
  signal?: AbortSignal;
  /** Opt out of the browser cache for endpoints that must be fresh. */
  noStore?: boolean;
};

/**
 * Fetch JSON, throwing HttpError on a non-2xx rather than returning an object
 * the caller has to inspect. Never swallows an abort: AbortError propagates so
 * callers can distinguish "cancelled" from "failed".
 */
export async function fetchJson<T = unknown>(
  url: string,
  { signal, noStore }: FetchJsonOptions = {},
): Promise<T> {
  const response = await fetch(url, {
    signal,
    ...(noStore ? { cache: 'no-store' as const } : {}),
    headers: { accept: 'application/json' },
  });

  if (!response.ok) {
    // Prefer a message the API supplied; fall back to the status line. Never
    // surface a raw upstream body, which is how PostgREST error text used to
    // reach the browser.
    //
    // `message` before `error`, and the order matters because the two fields
    // are different kinds of thing. An XRPC failure carries both: `error` is a
    // machine code (`InvalidRequest`), `message` is the sentence for a person
    // ("Unable to resolve handle"). Reading `error` first put the code on
    // screen — a mistyped handle rendered the literal word "InvalidRequest"
    // under a profile header. This app's own routes have no `message` and put
    // their sentence in `error`, so they still land on the second branch.
    let message = `Request failed with status ${response.status}`;
    try {
      const body = await response.json();
      const supplied =
        body && typeof body.message === 'string' && body.message
          ? body.message
          : body && typeof body.error === 'string'
            ? body.error
            : null;
      // Bounded, because "a message the API supplied" is only trustworthy as
      // far as it is short. An upstream that returns a page of text is the
      // case the note above is about.
      if (supplied && supplied.length <= 200) message = supplied;
    } catch {
      // non-JSON error body; the status message stands
    }
    throw new HttpError(response.status, message);
  }

  return response.json() as Promise<T>;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

type QueryState<T> = {
  data: T | null;
  loading: boolean;
  error: string | null;
};

/**
 * Fetch JSON on mount and whenever `url` changes, cancelling the previous
 * request. Pass `url === null` to hold off (e.g. while a debounce settles).
 *
 * Returns a `refetch` that cancels any in-flight request first, so a
 * double-clicked Refresh button can never interleave two responses.
 */
export function useJsonQuery<T = unknown>(
  url: string | null,
  options: { noStore?: boolean } = {},
) {
  const [state, setState] = useState<QueryState<T>>({
    data: null,
    loading: url !== null,
    error: null,
  });
  const controllerRef = useRef<AbortController | null>(null);
  const { noStore } = options;

  const run = useCallback(
    async (target: string) => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;

      setState((s) => ({ ...s, loading: true, error: null }));
      try {
        const data = await fetchJson<T>(target, {
          signal: controller.signal,
          noStore,
        });
        if (controller.signal.aborted) return;
        setState({ data, loading: false, error: null });
      } catch (err) {
        // An abort means someone newer took over; that request's result is no
        // longer wanted and must not clear the loading state.
        if (isAbortError(err) || controller.signal.aborted) return;
        setState({ data: null, loading: false, error: errorMessage(err) });
      }
    },
    [noStore],
  );

  useEffect(() => {
    if (url === null) return;
    void run(url);
    return () => controllerRef.current?.abort();
  }, [url, run]);

  const refetch = useCallback(() => {
    if (url !== null) void run(url);
  }, [url, run]);

  return { ...state, refetch };
}
