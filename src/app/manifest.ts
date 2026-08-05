/**
 * The web app manifest, served at /manifest.webmanifest.
 *
 * A route rather than a static file in public/, for the same reason robots.ts
 * is one: `start_url` and `scope` are relative here and stay correct on every
 * origin, and anything that ever needs to differ between production and staging
 * has somewhere to branch. Next emits the <link rel="manifest"> tag for this
 * file automatically — there is no matching entry in layout.tsx's metadata, and
 * adding one would print the tag twice.
 *
 * What each field is actually load-bearing for:
 *
 *   id            The app's identity, forever. Chrome keys an installed app on
 *                 this; if it is absent the identity falls back to start_url,
 *                 so a later change to start_url would orphan every existing
 *                 install and offer the app for installation again alongside
 *                 itself. Stated explicitly so start_url stays free to move.
 *
 *   display       'standalone' is what removes the browser chrome. iOS 16.4 and
 *                 later honour it; earlier iOS reads apple-mobile-web-app-capable
 *                 instead, which layout.tsx also sets.
 *
 *   theme_color   Android's status bar, and the splash on both platforms. The
 *                 live value is on the <meta> tag, which layout.tsx's blocking
 *                 script moves to match the stored theme; this one cannot be
 *                 conditional, so it is the default theme's ground.
 *
 *   background_color  The splash screen, drawn before any CSS has parsed. It
 *                 must be the page's ground or the launch flashes a different
 *                 colour than the app it is launching.
 */

import type { MetadataRoute } from 'next';

const DESCRIPTION =
  "The Internet's Bathroom. Post your flushes, see who else is in there, and keep every record in your own Atmosphere account.";

/** Matches GROUND.light in layout.tsx and --sky-soft in globals.css. */
const GROUND_LIGHT = '#dceefb';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Flushes',
    // Home screens truncate at about 12 characters, so this is the name that
    // has to survive — it happens to be the whole name.
    short_name: 'Flushes',
    description: DESCRIPTION,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: GROUND_LIGHT,
    theme_color: GROUND_LIGHT,
    lang: 'en',
    dir: 'ltr',
    categories: ['social', 'lifestyle'],

    // Deliberately no `orientation`. Locking to portrait is the reflex here and
    // it is wrong for an installed app on a tablet, where landscape is the way
    // the device is usually held.

    /* Two purposes, because a launcher picks by purpose and not by size, and
       the two want opposite artwork — see scripts/generate-icons.mjs. Both
       sizes of both purposes are listed: 192 and 512 are the pair Chrome
       requires before it will offer installation at all. */
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],

    /* Long-press the installed icon. Two, because only two things here are
       worth a second entry point: the thing the app is for, and the one page
       that is not a tap away from the feed. Padding the list out with About and
       Donate would push the useful one down a menu.

       No per-shortcut icons — a launcher falls back to the app icon, which is
       better than two more copies of the same roll. */
    shortcuts: [
      {
        name: 'New flush',
        short_name: 'Flush',
        description: 'Post a flush right now',
        url: '/?compose=1',
      },
      {
        name: 'Stats',
        description: 'Who is flushing, and how often',
        url: '/stats',
      },
    ],
  };
}
