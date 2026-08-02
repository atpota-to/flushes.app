import HomeSkeleton from '@/components/HomeSkeleton';

/**
 * Route-level loading UI. Deliberately skeletons rather than a spinner: the
 * shape of the feed is known ahead of the data, so the page can hold its
 * layout instead of collapsing to a centred dot and reflowing on arrival.
 */
export default function Loading() {
  return <HomeSkeleton />;
}
