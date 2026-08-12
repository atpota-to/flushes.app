/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,

  // `images.domains` was deprecated in Next 14 and removed in 16, so it would
  // have blocked the upgrade. remotePatterns is the replacement and is also
  // narrower: it pins the scheme and path rather than allowing any URL on the
  // host.
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'public.api.bsky.app', pathname: '/**' },
      { protocol: 'https', hostname: 'cdn.bsky.app', pathname: '/**' },
    ],
  },

  // Removed: `output: 'standalone'`. It was in the first commit that created
  // this file, under a comment about dynamic pages that had nothing to do with
  // it, and nothing has ever read what it produced — there is no Dockerfile and
  // no other deploy target in this repo. It is the option you set to self-host,
  // and it broke every production build for sixteen hours after the Next 16
  // upgrade.
  //
  // Why it broke. Next 16 builds with Turbopack by default, and in
  // `build/index.js` the file-tracing step is guarded
  // `if (bundler !== Bundler.Turbopack && ...)` while the standalone step that
  // consumes its output is guarded only `if (config.output === 'standalone')`.
  // Under Vercel's build adapter — the "Applying modifyConfig from Vercel" line
  // in the log — the trace file is never written, so the standalone step opened
  // a path that was not there:
  //
  //   Error: ENOENT: no such file or directory,
  //   open '/vercel/path0/.next/next-server.js.nft.json'
  //
  // It passed locally throughout, which is why it was not caught: without the
  // Vercel adapter the trace file does get written, so `next build` on this
  // machine succeeded every time while production was red.
  //
  // If this app is ever self-hosted, put it back guarded on the platform
  // (`...(process.env.VERCEL ? {} : { output: 'standalone' })`) rather than
  // unconditionally. Vercel builds its own functions and has no use for it.

  // `console.log` is a development tool here and reads like one — the profile
  // page narrates its whole crawl, and api-client announces every write. None
  // of it is secret, but it buries the `console.error` calls that are meant to
  // be found, so the noise is stripped from production builds and the two
  // levels that report a real problem are kept. Development keeps everything.
  compiler: {
    // Production only. Turbopack applies this in `next dev` too, which meant
    // `console.log` did nothing while developing — the one place it is for.
    // Measured: a log added to a component printed under `console.warn` and
    // not under `console.log`, on the dev server.
    ...(process.env.NODE_ENV === 'production'
      ? { removeConsole: { exclude: ['error', 'warn'] } }
      : {}),
  },

  // The sign-in page moved to /login. Permanent, because the old path may be
  // bookmarked; the OAuth callback is unaffected and stays at /auth/callback.
  //
  // Nothing in the app points here any more. Seven links in the engagement
  // layer did — every "Sign in to react" and "Sign in to reply" — so the app
  // was sending its own users through a redirect to reach its own page, and
  // this shim was load-bearing rather than the compatibility measure it reads
  // as. It can go once the bookmarks have aged out.
  async redirects() {
    return [{ source: '/auth/login', destination: '/login', permanent: true }];
  },

  // These packages reach for Node/browser APIs that shouldn't be bundled into
  // the server components graph. Was `experimental.serverComponentsExternalPackages`
  // until Next 15 stabilised it under this name; 16 rejects the old key.
  serverExternalPackages: ['@supabase/supabase-js', '@atproto/api'],

  // Removed: a `serverActions: { bodySizeLimit }` block used to sit here as a
  // sibling of `experimental` rather than inside it, so Next logged
  // "Unrecognized key(s)" and ignored it. It was moot regardless — there is not
  // a single "use server" directive in this codebase.
};

module.exports = nextConfig;
