'use client';

import { useEffect } from 'react';

/**
 * Registers public/sw.js. Renders nothing.
 *
 * Production only. In development Next serves unhashed chunks and rewrites them
 * over the top on every edit, so the cache-first rule in the worker — which is
 * only safe because a built URL names exactly one set of bytes — would hand back
 * whatever the module looked like the first time it was requested, and HMR
 * would appear to stop working.
 *
 * After load rather than during it. Registration kicks off the worker's own
 * install, which fetches the precache list, and doing that while the page is
 * still pulling its first chunks makes the first visit slower to buy something
 * only the second visit spends.
 *
 * Failures are swallowed. A refused registration (private mode, a locked-down
 * profile, an origin without a secure context) means the site behaves exactly
 * as it did before this file existed, which is not worth an error.
 */
export default function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (!('serviceWorker' in navigator)) return;

    const register = () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    };

    if (document.readyState === 'complete') {
      register();
      return;
    }

    window.addEventListener('load', register, { once: true });
    return () => window.removeEventListener('load', register);
  }, []);

  return null;
}
