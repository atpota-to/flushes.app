'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import styles from './NavigationBar.module.css';
import ProfileSearch from './ProfileSearch';
import ThemeToggle from './ThemeToggle';
import { useAuth } from '@/lib/auth-context';
import { isAbortError } from '@/lib/fetch-json';

export default function NavigationBar() {
  const pathname = usePathname();
  const { isAuthenticated, signOut, session } = useAuth();
  const [handle, setHandle] = useState<string | null>(null);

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

  const handleLogout = async () => {
    await signOut();
    setHandle(null); // Clear handle on logout
  };

  // Check if a link is active
  const isActive = (path: string) => {
    return pathname === path;
  };

  return (
    <nav className={styles.navbar}>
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
        
        <div className={styles.navLinks}>
          <Link href="/" className={`${styles.navLink} font-medium ${isActive('/') ? styles.active : ''}`}>
            Feed
          </Link>
          <Link href="/stats" className={`${styles.navLink} font-medium ${isActive('/stats') ? styles.active : ''}`}>
            Stats
          </Link>
          <Link href="/shortcut" className={`${styles.navLink} font-medium ${isActive('/shortcut') ? styles.active : ''}`}>
            Shortcut
          </Link>
          <Link href="/about" className={`${styles.navLink} font-medium ${isActive('/about') ? styles.active : ''}`}>
            About
          </Link>
          {isAuthenticated && handle && (
            <Link 
              href={`/profile/${handle}`} 
              className={`${styles.navLink} font-medium ${pathname.startsWith('/profile/') ? styles.active : ''}`}
            >
              Profile
            </Link>
          )}
        </div>
      </div>
      
      <div className={styles.secondRow}>
        <div className={styles.navSearch}>
          <ProfileSearch />
        </div>
        
        <div className={styles.navEnd}>
          <ThemeToggle />
          
          {isAuthenticated ? (
            <button onClick={handleLogout} className={`${styles.authButton} font-medium`}>
              Logout
            </button>
          ) : (
            <Link href="/auth/login" className={`${styles.authButton} font-medium`}>
              Login
            </Link>
          )}
        </div>
      </div>
    </nav>
  );
}