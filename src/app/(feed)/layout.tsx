import Entrance from '@/components/Entrance';
import UpdateNotePopup from '@/components/UpdateNotePopup';

/**
 * The home route, and the only one that gets a welcome.
 *
 * Entrance is mounted here rather than in the root layout, and the reason is
 * the closed page. `middleware.ts` rewrites every request to /closed while the
 * site is shut, and that page renders the door itself — so a copy in the root
 * layout would put a second door on top of it, and the knock would land on
 * whichever won the stacking context. Route-scoping is the fix, and it is also
 * simply where this belongs: a door is the front of a building, not the front
 * of every room in it.
 *
 * The check cannot be done inside the component. A rewrite preserves the URL
 * by design, so a browser sitting on /closed still reports whatever address it
 * was sent to, and `location.pathname` never says which page it is looking at.
 */
export default function FeedLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      {/* Switched off for everybody but `?entrance=1` — see ENTRANCE_ENABLED.
          Still mounted, because that override has to have something to open,
          and because the day it ships this file should not need editing. */}
      <Entrance />
      {/* Here rather than in the root layout for the same reason as the door:
          a note about what changed belongs where somebody arrives, not on top
          of the permalink they were sent. */}
      <UpdateNotePopup />
    </>
  );
}
