/**
 * The servers offered on the create-account flow.
 *
 * Flushes cannot create an account, and neither can any other client. An AT
 * Protocol account lives on a personal data server, and every PDS runs
 * registration itself — on its own authorize page, behind its own terms and
 * its own anti-abuse checks. So "create an account" here is exactly one
 * decision: which server, and then hand that server's base URL to `signIn()`.
 *
 * That works because a PDS or entryway URL is one of the three identifiers the
 * OAuth client resolves, alongside a handle and a DID. `OAuthResolver.resolve`
 * sends anything matching `^https?://` to `resolveFromService`, which skips
 * identity resolution entirely and asks the service for its metadata — a PDS
 * first, falling back to reading it as an entryway issuer. Nothing about the
 * request says "sign up": there is no account yet, so there is no `login_hint`
 * to send, and the server answers with its own sign-in-or-register page.
 * Whoever comes back through `/auth/callback` is authorized like anybody who
 * typed a handle — same redirect, same scope, same session.
 *
 * Which is why this list is data rather than a flow. Adding a host is a
 * one-line change and needs nothing else on our side; it only has to be a real
 * PDS or entryway with open registration that speaks OAuth.
 *
 * `region` is where the server keeps the data. It is on the row because it is
 * the one property that differs between these in a way somebody can actually
 * act on, and the one they cannot look up in the ten seconds they are willing
 * to spend here.
 */

export type PdsHost = {
  id: string;
  /** What the server calls itself. */
  name: string;
  /** Base URL, handed to `signIn()` as-is. */
  host: string;
  /** Shown under the name — the same string without the scheme. */
  domain: string;
  /** Where the account's data physically lives. */
  region: string;
  /** Names a lucide icon; the login page maps it to a component. */
  icon: 'cloud' | 'users' | 'globe' | 'server' | 'boxes';
  /** At most one, and it is the one somebody with no opinion should take. */
  recommended?: boolean;
};

export const PDS_HOSTS: PdsHost[] = [
  {
    id: 'bluesky',
    name: 'Bluesky',
    host: 'https://bsky.social',
    domain: 'bsky.social',
    region: 'United States',
    icon: 'cloud',
    recommended: true,
  },
  {
    id: 'blacksky',
    name: 'Blacksky',
    host: 'https://blacksky.app',
    domain: 'blacksky.app',
    region: 'United States',
    icon: 'users',
  },
  {
    id: 'eurosky',
    name: 'Eurosky',
    host: 'https://eurosky.social',
    domain: 'eurosky.social',
    region: 'Germany',
    icon: 'globe',
  },
  {
    id: 'selfhosted',
    name: 'self-hosted.social',
    host: 'https://selfhosted.social',
    domain: 'selfhosted.social',
    region: 'United States',
    icon: 'server',
  },
  {
    id: 'npmx',
    name: 'npmx',
    // The PDS is npmx.social. npmx.dev is a different host that only serves
    // that project's OAuth client metadata, and sending anyone there would
    // resolve to metadata for somebody else's client.
    host: 'https://npmx.social',
    domain: 'npmx.social',
    region: 'Germany',
    icon: 'boxes',
  },
];
