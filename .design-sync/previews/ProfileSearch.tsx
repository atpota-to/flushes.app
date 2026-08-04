import { ProfileSearch } from 'im-flushing';

/**
 * Handle lookup for the profile pages. The typeahead queries as you type, so
 * a still card shows the resting field — which is what the nav bar and the
 * profile pages both mount.
 */
export const Resting = () => (
  <div style={{ maxWidth: 420 }}>
    <ProfileSearch />
  </div>
);

/**
 * With `onNavigate` — the callback a container that expanded to reveal this
 * (the mobile nav) uses to collapse itself again once a handle is chosen.
 */
export const InsideACollapsingNav = () => (
  <div style={{ maxWidth: 420 }}>
    <ProfileSearch onNavigate={() => {}} />
  </div>
);
