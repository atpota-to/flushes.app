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

  output: 'standalone',

  // The sign-in page moved to /login. Permanent, because the old path was
  // linked from the app itself and may be bookmarked; the OAuth callback is
  // unaffected and stays at /auth/callback.
  async redirects() {
    return [{ source: '/auth/login', destination: '/login', permanent: true }];
  },

  experimental: {
    // These packages reach for Node/browser APIs that shouldn't be bundled
    // into the server components graph.
    serverComponentsExternalPackages: ['@supabase/supabase-js', '@atproto/api'],
  },

  // Removed: a `serverActions: { bodySizeLimit }` block used to sit here as a
  // sibling of `experimental` rather than inside it, so Next logged
  // "Unrecognized key(s)" and ignored it. It was moot regardless — there is not
  // a single "use server" directive in this codebase.
};

module.exports = nextConfig;
