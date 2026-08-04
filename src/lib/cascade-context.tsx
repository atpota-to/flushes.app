'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import FlushCascade from '@/components/FlushCascade';
import { prefersReducedMotion } from './motion';

interface CascadeContextType {
  /** Sends the water over the screen. A no-op under reduced motion. */
  cascade: () => void;
}

const CascadeContext = createContext<CascadeContextType>({ cascade: () => {} });

/**
 * Owns the one full-screen water effect and hands out the trigger.
 *
 * A context rather than a custom DOM event, to match how the theme and sound
 * preferences are already reached, and so the caller gets a typed function
 * instead of a magic string. A counter rather than a boolean: two flushes in
 * quick succession have to be able to restart it, and a boolean that is already
 * true cannot say "again".
 */
export function CascadeProvider({ children }: { children: ReactNode }) {
  const [runId, setRunId] = useState(0);

  const cascade = useCallback(() => {
    if (prefersReducedMotion()) return;
    setRunId((n) => n + 1);
  }, []);

  const value = useMemo(() => ({ cascade }), [cascade]);

  return (
    <CascadeContext.Provider value={value}>
      {children}
      <FlushCascade runId={runId} />
    </CascadeContext.Provider>
  );
}

export function useCascade() {
  return useContext(CascadeContext);
}
