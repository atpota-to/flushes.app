import { ProfileSearch } from 'im-flushing';

/**
 * Handle lookup for the profile pages. The typeahead queries as you type, so a
 * still card shows the resting field — which is what the nav bar and the
 * profile pages both mount.
 *
 * No second cell for `onNavigate`: it is a callback the mobile nav uses to
 * collapse itself once a handle is chosen, and it changes nothing about how
 * the field renders.
 */
export const Resting = () => (
  <div style={{ maxWidth: 420 }}>
    <ProfileSearch />
  </div>
);
