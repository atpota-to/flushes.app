// Host shim for `next/navigation` — see .design-sync/tsconfig.bundle.json.
//
// The real hooks read Next's app-router context. Outside a Next app there is
// no such context: `useRouter()` returns null and calling it throws, and the
// module itself reaches for `process.env.__NEXT_*` at import time, which is
// what took the whole bundle down.
//
// `usePathname` returning '/' is a deliberate choice, not a placeholder: it is
// what makes NavigationBar render its home tab active, which is the state
// worth showing on a preview card.

export function usePathname(): string {
  return '/';
}

export function useSearchParams(): URLSearchParams {
  return new URLSearchParams();
}

export function useParams<T extends Record<string, string | string[]>>(): T {
  return {} as T;
}

export function useSelectedLayoutSegment(): string | null {
  return null;
}

export function useSelectedLayoutSegments(): string[] {
  return [];
}

export type PreviewRouter = {
  push: (href: string) => void;
  replace: (href: string) => void;
  back: () => void;
  forward: () => void;
  refresh: () => void;
  prefetch: (href: string) => void;
};

// Inert, but not silent — a card that navigates on click should say so in the
// console rather than look broken.
const router: PreviewRouter = {
  push: (href) => console.info(`[design-sync] router.push(${href}) — inert in previews`),
  replace: (href) => console.info(`[design-sync] router.replace(${href}) — inert in previews`),
  back: () => {},
  forward: () => {},
  refresh: () => {},
  prefetch: () => {},
};

export function useRouter(): PreviewRouter {
  return router;
}

export function redirect(_href: string): never {
  throw new Error('[design-sync] redirect() is not available in previews');
}

export function notFound(): never {
  throw new Error('[design-sync] notFound() is not available in previews');
}
