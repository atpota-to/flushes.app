// Host shim for `next/link` — see .design-sync/tsconfig.bundle.json.
//
// Not a rewrite of anything in this repo. `next/link` is host infrastructure,
// like react/react-dom (which the converter already externalises to
// window.React). Bundling the real one drags in Next's client router, which
// (a) reads `process.env.__NEXT_ROUTER_BASEPATH` and friends, and `process`
// does not exist in a browser IIFE, so the whole bundle threw on evaluation
// and every export went missing from window.Squish, and (b) needs an app
// router mounted above it, which nothing in claude.ai/design provides.
//
// A design built from these components needs Link to be an anchor. That is
// what it is here.

import React from 'react';

type Href = string | { pathname?: string; query?: Record<string, unknown>; hash?: string };

export type LinkProps = Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  href: Href;
  // Accepted and ignored: navigation-behaviour props with no meaning outside a router.
  replace?: boolean;
  scroll?: boolean;
  prefetch?: boolean;
  shallow?: boolean;
  passHref?: boolean;
  legacyBehavior?: boolean;
  locale?: string | false;
};

function toHref(href: Href): string {
  if (typeof href === 'string') return href;
  if (!href) return '#';
  const q = href.query
    ? '?' + new URLSearchParams(Object.entries(href.query).map(([k, v]) => [k, String(v)])).toString()
    : '';
  return `${href.pathname ?? ''}${q}${href.hash ?? ''}` || '#';
}

const Link = React.forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { href, replace, scroll, prefetch, shallow, passHref, legacyBehavior, locale, children, ...rest },
  ref,
) {
  return (
    <a ref={ref} href={toHref(href)} {...rest}>
      {children}
    </a>
  );
});

export default Link;
