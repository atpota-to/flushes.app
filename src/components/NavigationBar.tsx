'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import styles from './NavigationBar.module.css';
import ProfileSearch from './ProfileSearch';
import ThemeToggle from './ThemeToggle';
import { useAuth } from '@/lib/auth-context';
import { isAbortError } from '@/lib/fetch-json';

/** The fixed destinations, in bar order. Profile is appended when signed in. */
const DESTINATIONS = [
  { href: '/', label: 'Feed' },
  { href: '/stats', label: 'Stats' },
  { href: '/shortcut', label: 'Shortcut' },
  { href: '/about', label: 'About' },
];

const CloseIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="18" y1="6" x2="6" y2="18"></line>
    <line x1="6" y1="6" x2="18" y2="18"></line>
  </svg>
);

const SearchIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="8"></circle>
    <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
  </svg>
);

export default function NavigationBar() {
  const pathname = usePathname();
  const { isAuthenticated, signOut, session } = useAuth();
  const [handle, setHandle] = useState<string | null>(null);

  // The destinations are pills now and fit on their own line at 360px, so the
  // menu that used to hold them is gone. The search field is the one part that
  // still cannot share a line with everything else on a phone, so below 768px
  // it hides behind a magnifier. Above 768px the field is always on show and
  // the button that expands it is display:none — absent from the
  // accessibility tree — so this flag is not observable there.
  const [searchOpen, setSearchOpen] = useState(false);

  const navRef = useRef<HTMLElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const searchId = useId();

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

  // A completed navigation means the expanded search has done its job.
  useEffect(() => {
    setSearchOpen(false);
  }, [pathname]);

  // Escape collapses the search and hands focus back to the magnifier, so a
  // keyboard user is never left focused inside a field that has just
  // disappeared. ProfileSearch stops the event when its own suggestion list is
  // open, so the first press closes only the list.
  useEffect(() => {
    if (!searchOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setSearchOpen(false);
      searchButtonRef.current?.focus();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [searchOpen]);

  // Reaching for the feed behind an open search should dismiss it, rather than
  // costing a second trip to the button that opened it. No focus restoration
  // here: the pointer has already said where it wants to be.
  useEffect(() => {
    if (!searchOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        setSearchOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [searchOpen]);

  // An expanding search affordance that does not take the caret is just a
  // smaller search box.
  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  const closeSearch = useCallback(() => setSearchOpen(false), []);

  const toggleSearch = () => {
    setSearchOpen((open) => !open);
  };

  const handleLogout = async () => {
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
  ];

  return (
    <nav
      ref={navRef}
      className={`${styles.navbar} ${searchOpen ? styles.searchExpanded : ''}`}
    >
      <div className={styles.navStart}>
        <Link href="/" className={styles.logo}>
          <Image
            src="/flushes-logo-horizontal.png"
            alt="Flushes Logo"
            width={200}
            height={53}
            priority
            className={styles.logoImage}
          />
        </Link>
      </div>

      <div className={styles.secondRow}>
        <div id={searchId} className={styles.navSearch}>
          <ProfileSearch ref={searchInputRef} onNavigate={closeSearch} />
        </div>

        <button
          type="button"
          ref={searchButtonRef}
          className={styles.iconButton}
          onClick={toggleSearch}
          aria-expanded={searchOpen}
          aria-controls={searchId}
          aria-label={searchOpen ? 'Close profile search' : 'Search profiles'}
        >
          {searchOpen ? <CloseIcon /> : <SearchIcon />}
        </button>

        <div className={styles.navEnd}>
          <ThemeToggle />

          {isAuthenticated ? (
            <button onClick={handleLogout} className={styles.authButton}>
              Logout
            </button>
          ) : (
            <Link href="/auth/login" className={styles.authButton}>
              Login
            </Link>
          )}
        </div>
      </div>

      {/* One list, one shape: a scrolling row of pills, on its own line under
          the wordmark on a phone and inline between the wordmark and the
          utilities on a desktop. Rendering it twice would put every
          destination into the accessibility tree twice.
          It sits after .secondRow in the DOM because that is where it is
          painted on every width below 1080px — the destinations take the line
          under the utility cluster there, so tab order follows the eye. The
          desktop row moves .secondRow to the end instead, which reorders
          within a single horizontal line rather than across lines. */}
      <div className={styles.navLinks}>
        {destinations.map((destination) => (
          <Link
            key={destination.href}
            href={destination.href}
            className={`${styles.navLink} ${destination.active ? styles.active : ''}`}
            // Exact match, not destination.active: the Profile item styles
            // itself as active anywhere under /profile/, including on
            // somebody else's page, and aria-current="page" there would be
            // a lie.
            aria-current={pathname === destination.href ? 'page' : undefined}
          >
            {destination.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
