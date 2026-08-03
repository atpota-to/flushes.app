import type { Metadata } from 'next';

/**
 * A layout that exists only to carry metadata.
 *
 * `page.tsx` is a client component — it needs the OAuth session to know who is
 * looking — and a client component cannot export `metadata`. This is the
 * standard way round that, and it is the whole file.
 *
 * `noindex, nofollow` is belt and braces with the `Disallow: /admin` in
 * robots.ts: robots.txt asks a crawler not to fetch the page, this tells one
 * that fetched it anyway not to list it. Neither is a security measure and
 * neither pretends to be — the page is harmless to look at, since the form it
 * holds writes to one repo and a PDS will not let anyone else write there.
 */
export const metadata: Metadata = {
  title: 'Admin · Flushes',
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
