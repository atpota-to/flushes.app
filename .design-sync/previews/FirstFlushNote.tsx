import { useState } from 'react';
import { FirstFlushNote } from 'im-flushing';

// The note is shown once per device, EVER: it writes its localStorage flag the
// moment it appears rather than when it is dismissed. Preview pages share an
// origin, so the first card to render it sets the flag and every card after
// that is correctly — and uselessly — blank.
//
// Clearing the key in a lazy useState initializer runs before the child mounts
// and therefore before its own effect reads the flag, which makes the story
// deterministic no matter what rendered before it.
const FIRST_FLUSH_NOTE_KEY = 'flushes-donate-note';

function useForgetTheDevice() {
  useState(() => {
    try {
      window.localStorage.removeItem(FIRST_FLUSH_NOTE_KEY);
    } catch {
      // Private mode. Nothing to forget.
    }
    return null;
  });
}

/**
 * Shown once, after the visitor's first flush of the session — the line that
 * explains where the record actually went.
 */
export const Shown = () => {
  useForgetTheDevice();
  return <FirstFlushNote show />;
};

/**
 * `show={false}` renders nothing at all, so a page can mount this
 * unconditionally. An empty cell here is the component working.
 */
export const Hidden = () => {
  useForgetTheDevice();
  return <FirstFlushNote show={false} />;
};
