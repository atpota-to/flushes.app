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
        <h2>If it doesn&rsquo;t work</h2>
        <p>
          The <Link href="/about">About page</Link> covers what a flush is and where it
          is stored. Anything else goes to <a href="https://bsky.app/profile/flushes.app" target="_blank" rel="noopener noreferrer">@flushes.app</a> on Bluesky.
        </p>
      </div>
      </div>
    </div>
  );
}