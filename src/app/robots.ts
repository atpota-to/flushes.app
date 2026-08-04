/**
 * robots.txt, and the reason it needs to be generated rather than a static file
 * in `public/`.
 *
 * `testing.flushes.app` serves the same content as production from the same
 * build. Left to itself a crawler will index both, and two copies of every
 * profile and every permalink competing under two hostnames is the ordinary way
 * a staging domain damages the site it is staging for. Vercel adds
 * `X-Robots-Tag: noindex` to its own `*.vercel.app` preview URLs, but not to a
 * custom domain pointed at a preview branch, which is exactly what staging is.
 *
 * So: production says come in, everything else says stay out. `siteOrigin()`
 * defaults to production when `SITE_ORIGIN` is unset, which means the failure
 * mode of a misconfigured staging deploy is an indexable staging copy rather
 * than a de-indexed production site. That is the wrong direction, and it is the
 * one worth accepting — the alternative fails closed on the only origin that
 * matters.
 */

import type { MetadataRoute } from 'next';
import { isProductionOrigin } from '@/lib/site-url';

export default function robots(): MetadataRoute.Robots {
  if (!isProductionOrigin()) {
    return { rules: { userAgent: '*', disallow: '/' } };
  }

  // There was no robots.txt before this file, so allow-everything is what
  // production already had. Stated explicitly rather than left to the default,
  // because the whole point of the branch above is that the two origins say
  // different things and both should be legible here.
  //
  // /admin is the one exception. It is not secret — it holds a form that only
  // works for one account and a PDS refuses everybody else regardless — but it
  // is a page with nothing on it for a reader, and a search result pointing at
  // it is a worse answer to every query than the page it displaced.
  return { rules: { userAgent: '*', allow: '/', disallow: '/admin' } };
}
