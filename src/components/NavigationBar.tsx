'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { LogIn, Search, Settings, User } from 'lucide-react';
import styles from './NavigationBar.module.css';
import ProfileSearch from './ProfileSearch';
import SearchModal from './SearchModal';
import ThemeToggle from './ThemeToggle';
import SoundToggle from './SoundToggle';
import FundraiserBar from './FundraiserBar';
import { useAuth } from '@/lib/auth-context';
import { blowBubbles } from '@/lib/soap';
import { ADMIN_DID, ASK_CTA, TRANS_FLAG } from '@/lib/fundraiser';

/**
 * The pages, in bar order. Admin is appended for the one account that has it.
 *
 * Settings is not here and Profile is not here, though both are pages. They are
 * the two destinations that are also *about you* rather than about the app, and
 * they live in the utility cluster at the other end of the bar — see .navEnd
 * below. What is left in this list is the four things everybody has, which is
 * also what makes it a clean two-by-two in the phone panel.
 */
const DESTINATIONS = [
  { href: '/', label: 'Feed' },
  { href: '/stats', label: 'Stats' },
  { href: '/shortcut', label: 'Shortcut' },
  { href: '/about', label: 'About' },
];

export default function NavigationBar() {
  const pathname = usePathname();
  // The handle is resolved once by the auth context and read here, rather than
  // fetched again per surface: the feed needs the same answer the moment a
  // flush is written, and two lookups of the same DID would drift apart on a
  // handle change.
  const { isAuthenticated, session, handle } = useAuth();

  // Destinations, search, theme and auth are more than one line can hold on a
  // phone — laid out flat they wrapped the bar to two crowded rows. Below
  // 1080px they all live in one panel behind this button; at 1080px the panel
  // is laid out inline, the button is display:none (so absent from the
  // accessibility tree) and this flag is not observable.
  const [menuOpen, setMenuOpen] = useState(false);

  // The desktop bar carries a button where the search field used to be; this is
  // what it opens. Never true below 1080px — the trigger is display:none there
  // and the field is in the panel instead, which is where a search box belongs
  // when there is a whole panel to put it in.
  const [searchOpen, setSearchOpen] = useState(false);

  const navRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  const panelId = useId();

  // A completed navigation means the menu has done its job, and so has the
  // search palette. The palette closes itself when a suggestion is chosen, so
  // this is for the arrivals it does not hear about — a back button pressed
  // while it is open, most of all.
  useEffect(() => {
    setMenuOpen(false);
    setSearchOpen(false);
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

  // Check if a link is active
  const isActive = (path: string) => {
    return pathname === path;
  };

  const destinations = [
    ...DESTINATIONS.map((destination) => ({ ...destination, active: isActive(destination.href) })),
    // The account that publishes the fundraiser total gets the way to it. Only
    // that account: for everybody else /admin is a page saying it is not for
    // them, and a permanent nav item leading somewhere that says no is worse
    // than no item. Compared by DID rather than by the handle resolved below,
    // which is a claim that arrives a round trip later.
    ...(session?.sub === ADMIN_DID
      ? [{ href: '/admin', label: 'Admin', active: isActive('/admin') }]
      : []),
  ];

  /**
   * Where the account chip points.
   *
   * The handle is preferred and the DID is the fallback, because `handle`
   * resolves a round trip after `isAuthenticated` does — so for the first moment
   * of every signed-in page load there is a chip on screen with nowhere to send
   * anybody. /profile/[handle] takes either identifier, which makes that gap an
   * uglier URL for a second rather than a dead control.
   */
  const profileHref = handle
    ? `/profile/${handle}`
    : session?.sub
      ? `/profile/${session.sub}`
      : null;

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

          {/* The utility cluster: theme, sound, settings, you.
              Four controls that are about your copy of the app rather than
              about the app, in that order — the two the browser remembers, the
              page that holds the rest of them, and the account they belong to.

              From 1080px up the search button sits immediately before this (see
              .navSearch, which .navEnd's `order` puts it ahead of), so the row
              reads search, mode, sound, settings, account. In the phone panel it
              is a two-column grid, which pairs mode with sound and settings with
              the account chip. */}
          <div className={styles.navEnd}>
            <ThemeToggle />
            {/* Beside the theme, because they are the same kind of thing: a
                preference this browser remembers. Sound is off until somebody
                asks for it here — see lib/sound.ts. */}
            <SoundToggle />

            {/* Settings was a destination pill until it was the widest label in
                the bar that nobody needs to read. It belongs here rather than
                among the pages: everything on it is a preference, which is what
                the two controls above it are, and it is the page they overflow
                into once there are more of them than a bar can hold.

                The label is clipped rather than dropped from 1080px up, so the
                cog keeps the accessible name "Settings" — the word anybody
                driving the page by voice would say to it, and the word they
                would have said at every narrower width where it is on screen. */}
            <Link
              href="/settings"
              className={`${styles.navEndLink} ${styles.iconOnly} ${isActive('/settings') ? styles.active : ''}`}
              data-sound="tap"
              aria-current={isActive('/settings') ? 'page' : undefined}
              onClick={closeMenu}
            >
              <Settings size={20} aria-hidden="true" />
              <span className={styles.navEndLabel}>Settings</span>
            </Link>

            {/* The account, in one slot: the way in when there is nobody signed
                in, and the way to your own page when there is. They are the same
                question — "who is this" — so they get the same corner rather
                than a sign-in control that turns into a sign-out one and a
                Profile pill parked among the pages.

                Signing out moved to /settings with that change. It is not a
                thing anybody does often, it is the one account action that
                cannot be undone by pressing it again, and a cog two controls to
                the left is a shorter trip to it than the old button was worth. */}
            {isAuthenticated && profileHref ? (
              <Link
                href={profileHref}
                className={`${styles.authButton} ${styles.iconOnly}`}
                data-sound="tap"
                // Exact match, not a /profile/ prefix test: this chip points at
                // your page and somebody else's is also under /profile/, where
                // aria-current="page" would be a lie. It compares against the
                // href it actually has, so it stays true through the moment the
                // handle resolves and the href changes from the DID form.
                aria-current={pathname === profileHref ? 'page' : undefined}
                onClick={closeMenu}
              >
                <User size={20} aria-hidden="true" />
                <span className={styles.navEndLabel}>Profile</span>
              </Link>
            ) : (
              <Link href="/login" className={styles.authButton} data-sound="tap">
                <LogIn size={18} aria-hidden="true" />
                Sign in
              </Link>
            )}
          </div>

          {/* Search, twice over and never both at once — the field for the
              panel, the button for the bar. This is the same trade the menu
              button and the fundraiser block already make in this component:
              one of the pair is display:none at any given width, which takes it
              out of the accessibility tree with it, so nothing is ever offered
              in duplicate.

              The field is what belongs in the panel. It is a column with room
              to spare down there, the results list has the whole width to fall
              into, and putting a button in front of it would be a tap in front
              of a box that was already open.

              The bar has no such room. The field there was 210px that shrank to
              110px whenever a destination needed the space — narrower than most
              of the handles anybody would type into it — and it was the one item
              on the row declared shrinkable, so every other thing that grew came
              out of it. A 44px button costs the row a fifth of that and opens
              something that can be as wide as a handle actually is. */}
          <div className={styles.navSearch}>
            <div className={styles.navSearchField}>
              <ProfileSearch onNavigate={closeMenu} />
            </div>

            <button
              type="button"
              className={styles.searchTrigger}
              // Bright: it opens more than itself. Same as the menu button,
              // which is the other control in this bar that does.
              data-sound="bright"
              onClick={() => setSearchOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={searchOpen}
              aria-label="Search profiles"
            >
              <Search size={20} aria-hidden="true" />
            </button>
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

      {/* Outside the panel, because it is not part of it: a <dialog> in the top
          layer, portalled to <body>, which is the only place a surface that has
          to cover the page can live. It stays mounted while closed so that
          close() has an element to run on — that is what hands focus back to
          the button above. */}
      <SearchModal isOpen={searchOpen} onClose={() => setSearchOpen(false)} />
    </nav>
  );
}
