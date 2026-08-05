'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { LogIn, LogOut } from 'lucide-react';
import styles from './NavigationBar.module.css';
import ProfileSearch from './ProfileSearch';
import ThemeToggle from './ThemeToggle';
import SoundToggle from './SoundToggle';
import FundraiserBar from './FundraiserBar';
import { useAuth } from '@/lib/auth-context';
import { blowBubbles } from '@/lib/soap';
import { isAbortError } from '@/lib/fetch-json';
import { ADMIN_DID, ASK_CTA, TRANS_FLAG } from '@/lib/fundraiser';

/**
 * The fixed destinations, in bar order. Profile is appended when signed in.
 *
 * Settings is in the fixed list rather than behind a session, unlike Profile
 * and Admin: everything on it works signed out — theme, sound, both palettes
 * and the swipe pair are all stored in the browser — and signing in adds
 * syncing rather than the settings themselves. Last, because it is the one
 * destination somebody goes to on purpose having already decided to.
 */
const DESTINATIONS = [
  { href: '/', label: 'Feed' },
  { href: '/stats', label: 'Stats' },
  { href: '/shortcut', label: 'Shortcut' },
  { href: '/about', label: 'About' },
  { href: '/settings', label: 'Settings' },
];

export default function NavigationBar() {
  const pathname = usePathname();
  const { isAuthenticated, signOut, session } = useAuth();
  const [handle, setHandle] = useState<string | null>(null);

  // Destinations, search, theme and auth are more than one line can hold on a
  // phone — laid out flat they wrapped the bar to two crowded rows. Below
  // 1080px they all live in one panel behind this button; at 1080px the panel
  // is laid out inline, the button is display:none (so absent from the
  // accessibility tree) and this flag is not observable.
  const [menuOpen, setMenuOpen] = useState(false);

  const navRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  const panelId = useId();

  // Fetch user's handle when authenticated
  useEffect(() => {
    if (!isAuthenticated || !session?.sub || handle) return;
    const controller = new AbortController();
    fetchUserHandle(session.sub, controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, session?.sub, handle]);

  // Resolve the signed-in DID to a handle for display.
  //
  // /api/bluesky/profile does the resolution server-side and verifies the
  // handle points back at this DID before returning it. Reading the DID
  // document straight from the browser was the previous first attempt, but it
  // took `alsoKnownAs[0]` at face value — that field is written by whoever
  // controls the DID, so it is a claim rather than proof. One round trip to
  // our own origin is also more reliable than a cross-origin read of
  // plc.directory, which is subject to CORS and doesn't cover did:web at all.
  const fetchUserHandle = async (did: string, signal?: AbortSignal) => {
    try {
      const response = await fetch('/api/bluesky/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ did }),
        signal,
      });

      if (response.ok) {
        const data = await response.json();
        if (data.handle) setHandle(data.handle);
      }
    } catch (error) {
      if (isAbortError(error)) return;
      console.warn('Failed to resolve handle:', error);
    }
  };

  // A completed navigation means the menu has done its job.
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  // Escape collapses the menu and hands focus back to the button, so a keyboard
  // user is never left focused inside a panel that has just disappeared.
  // ProfileSearch stops the event while its own suggestion list is open, so the
  // first press closes only the list.
  useEffect(() => {
    if (!menuOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      menuButtonRef.current?.focus();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [menuOpen]);

  // Reaching for the feed behind an open menu should dismiss it, rather than
  // costing a second trip to the button that opened it. No focus restoration
  // here: the pointer has already said where it wants to be.
  useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [menuOpen]);

  // Deliberately no autofocus into the search field when the menu opens: it
  // would raise the keyboard on a phone over a panel the user opened to read.
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  const handleLogout = async () => {
    setMenuOpen(false);
    await signOut();
    setHandle(null); // Clear handle on logout
  };

  // Check if a link is active
  const isActive = (path: string) => {
    return pathname === path;
  };

  const destinations = [
    ...DESTINATIONS.map((destination) => ({ ...destination, active: isActive(destination.href) })),
    ...(isAuthenticated && handle
      ? [
          {
            href: `/profile/${handle}`,
            label: 'Profile',
            active: pathname.startsWith('/profile/'),
          },
        ]
      : []),
    // The account that publishes the fundraiser total gets the way to it. Only
    // that account: for everybody else /admin is a page saying it is not for
    // them, and a permanent nav item leading somewhere that says no is worse
    // than no item. Compared by DID rather than by the handle resolved above,
    // which is a claim that arrives a round trip later.
    ...(session?.sub === ADMIN_DID
      ? [{ href: '/admin', label: 'Admin', active: isActive('/admin') }]
      : []),
  ];

  return (
    <nav ref={navRef} className={styles.navbar}>
      {/* The logo, taken apart: the wordmark holds the left end and the roll
          becomes the control on the right. They are the two halves of the same
          mark, so the bar still reads as the logo — the roll has just moved
          across and picked up a job. */}
      <div className={styles.navBar}>
        <Link href="/" className={styles.logo}>
          {/* Set in decoy, not the wordmark PNG. It is the same typeface the
              mark is drawn in, so it is the mark — and as text it scales
              without resampling, recolours with the theme, takes the system's
              own drop shadow, and is selectable and readable by a screen
              reader without an alt attribute standing in for it. */}
          <span className={styles.logoWordmark}>Flushes</span>
          {/* The roll rejoins the wordmark only where the menu button that
              normally carries it is gone, so the desktop bar still shows the
              whole lockup and no width ever holds two of them. */}
          <Image
            src="/flushes-roll.png"
            alt=""
            width={575}
            height={640}
            className={styles.logoRoll}
          />
        </Link>

        <button
          type="button"
          ref={menuButtonRef}
          className={styles.menuButton}
          // The brightest bubble in the set. This is the control that opens
          // the whole panel, so it gets the top of the range; ButtonSounds
          // reads this and plays it on click, keyboard included.
          data-sound="bright"
          // The roll is soap, too. Opening the panel sends a few bubbles up off
          // it; closing does not, because a dismissal that celebrates itself is
          // a dismissal that gets in the way. The sound is the same either way
          // — it is the button being pressed, not the panel arriving.
          onClick={(event) => {
            const roll = event.currentTarget;
            setMenuOpen((open) => {
              if (!open) blowBubbles(roll, { count: 6, rise: 110 });
              return !open;
            });
          }}
          aria-expanded={menuOpen}
          aria-controls={panelId}
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
        >
          <Image
            src="/flushes-roll.png"
            alt=""
            width={575}
            height={640}
            priority
            className={styles.menuRoll}
          />
        </button>
      </div>

      {/* Everything else, in one panel. Collapsed behind the button below
          1080px and laid out inline above it — one copy either way, because
          rendering it twice would put every destination into the accessibility
          tree twice. It follows .navStart in the DOM and is painted after it at
          every width, so tab order follows the eye and no `order` is needed
          anywhere in this component. */}
      <div
        id={panelId}
        className={`${styles.navPanel} ${menuOpen ? styles.navPanelOpen : ''}`}
      >
        <div className={styles.navPanelInner}>
          <div className={styles.navLinks}>
            {destinations.map((destination) => (
              <Link
                key={destination.href}
                href={destination.href}
                className={`${styles.navLink} ${destination.active ? styles.active : ''}`}
                // A pill in a row of pills is a button as far as anybody
                // pressing it is concerned; ButtonSounds leaves bare anchors
                // alone, so the ones that are really controls ask by name.
                data-sound="tap"
                // Exact match, not destination.active: the Profile item styles
                // itself as active anywhere under /profile/, including on
                // somebody else's page, and aria-current="page" there would be
                // a lie.
                aria-current={pathname === destination.href ? 'page' : undefined}
                // Closes the panel even when the destination is the page we are
                // already on, which produces no pathname change to react to.
                onClick={closeMenu}
              >
                {destination.label}
              </Link>
            ))}
          </div>

          <div className={styles.navEnd}>
            <ThemeToggle />
            {/* Beside the theme, because they are the same kind of thing: a
                preference this browser remembers. Sound is off until somebody
                asks for it here — see lib/sound.ts. */}
            <SoundToggle />

            {isAuthenticated ? (
              <button onClick={handleLogout} className={styles.authButton}>
                <LogOut size={18} aria-hidden="true" />
                Logout
              </button>
            ) : (
              <Link href="/login" className={styles.authButton} data-sound="tap">
                <LogIn size={18} aria-hidden="true" />
                Login
              </Link>
            )}
          </div>

          <div className={styles.navSearch}>
            <ProfileSearch onNavigate={closeMenu} />
          </div>

          {/* The fundraiser, at the bottom of the open panel and below the
              search field: how far along it is, and the way to add to it.

              The button goes to /donate rather than straight out, like every
              other internal surface — the outbound link lives on one page, so
              there is one place to change it and one place that explains what
              it is for before somebody arrives at a payment form. It never
              reads a bare "Donate"; see ASK_CTA for why.

              The bar is passed no href, so it renders as a readout with no
              button of its own. Two donate controls stacked in one panel would
              be one ask too many, and the one that names the charity is the
              one worth keeping.

              This used to override the line above the track as well, because
              the bar's default named the charity and this panel already had.
              The default is SHORT_ASK's "Fundraising for trans youth" on
              every surface now, which is what this passed — so the override
              is gone and the pairing is the same.

              Hidden from 1080px up, where this panel is laid out inline as a
              single nowrap row that is already close to full — see the module.
              The footer carries the ask at that width. */}
          <div className={styles.navFundraiser}>
            {/* Mounted only while the panel is open, and that is load-bearing
                rather than tidiness: this component is in the root layout, so
                an always-mounted bar would fire the fundraiser fetch on every
                page in the app — /login, /shortcut, every permalink — for a
                figure nobody on those pages asked to see. The store is
                module-scoped, so the first open pays for it and every later one
                reads the answer already sitting there. */}
            {menuOpen && <FundraiserBar surface="flat" />}
            <Link href="/donate" className={styles.navDonate} data-sound="tap" onClick={closeMenu}>
              <span>
                {ASK_CTA}{'\u00A0'}<span aria-hidden="true">{TRANS_FLAG}</span>
              </span>
            </Link>
          </div>
        </div>
      </div>
    </nav>
  );
}
