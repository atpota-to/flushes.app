import { NavigationBar } from 'im-flushing';

/**
 * The site header: wordmark and roll lockup, the nav, and the controls.
 *
 * It reads auth from context and the current path from `usePathname()`, which
 * the sync stubs to `'/'` — so the home tab shows active, which is the state
 * worth seeing. Signed out is what a card renders, because the preview has no
 * session; that is also the state most visitors meet.
 */
export const SignedOut = () => <NavigationBar />;
