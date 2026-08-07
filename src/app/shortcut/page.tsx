'use client';

import Link from 'next/link';
import styles from './shortcut.module.css';

export default function ShortcutPage() {

  const handleDownload = () => {
    // Usually this would be a direct link to the shortcut file
    window.open('https://www.icloud.com/shortcuts/f4e386916d554300997c003c7ef69244', '_blank');
  };

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <h1 className={styles.title}>Apple Shortcut</h1>
        <p className={styles.subtitle}>Post a flush without opening the site. Stick an NFC tag by the toilet and it fires on tap.</p>
        <button onClick={handleDownload} className={styles.downloadButton}>
            Download Shortcut
          </button>
          <div className={styles.helpSection}>
        <h2>Have questions?</h2>
        <p>
          The <Link href="/about">About page</Link> has some answers, anything else you
          can DM to <a href="https://bsky.app/profile/flushes.app" target="_blank" rel="noopener noreferrer">@flushes.app</a> on Bluesky.
        </p>
        {/* The shortcut is the part of Flushes most likely to break in a way
            nobody here can see: it runs on somebody else's phone, against an
            iOS version and an NFC tag we have no record of. So this page gets
            the pointer that says where a broken one can be reported and read
            by other people who might have the same phone. */}
        <p>
          If it stops working, or you want it to do something it doesn&rsquo;t, say so on the{' '}
          <Link href="/feedback">feedback board</Link>.
        </p>
      </div>
      </div>
    </div>
  );
}