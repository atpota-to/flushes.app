// Bundle entry for /design-sync.
//
// flushes.app is a Next.js application, not a published component package, so
// there is no `dist/` for the converter to bundle. Its fallback — `export *`
// from every source file — would export nothing here, because almost every
// component in src/components is a DEFAULT export and `export *` skips
// defaults. This file is the explicit entry instead: it names each component
// once, as a named export, which is what `window.Squish.<Name>` needs.
//
// Keep in sync with `componentSrcMap` in .design-sync/config.json — the
// converter takes its component list from there and its runtime exports from
// here, so a name in one and not the other is either a missing card or a
// broken one.
//
// Excluded deliberately (they render nothing — pure behaviour):
//   ButtonSounds, EmojiLift, ScrollToTop, ServiceWorkerRegistrar

// ── Feed
export { default as ReplyThread } from '../src/components/ReplyThread';
export { default as ReactionBar } from '../src/components/ReactionBar';
export { default as SwipeToReact } from '../src/components/SwipeToReact';
export { default as EngagementDrawer } from '../src/components/EngagementDrawer';
export { default as FlushSheet } from '../src/components/FlushSheet';

// ── Compose
export { default as ComposeFlushModal } from '../src/components/ComposeFlushModal';
export { default as EditFlushModal } from '../src/components/EditFlushModal';
export { default as HoldToFlush } from '../src/components/HoldToFlush';
export { default as EmojiDial } from '../src/components/EmojiDial';

// ── Stats
export { default as ContributionGraph } from '../src/components/ContributionGraph';
export { default as EmojiTrends } from '../src/components/EmojiTrends';
export { default as LiveOdometer } from '../src/components/LiveOdometer';
export { default as AchievementGrid } from '../src/components/AchievementGrid';
export { default as StreakBadge } from '../src/components/StreakBadge';
export { default as FlushBuddies } from '../src/components/FlushBuddies';

// ── Chrome
export { default as NavigationBar } from '../src/components/NavigationBar';
export { default as SiteFooter } from '../src/components/SiteFooter';
export { default as ThemeToggle } from '../src/components/ThemeToggle';
export { default as SoundToggle } from '../src/components/SoundToggle';
export { default as ProfileSearch } from '../src/components/ProfileSearch';

// ── Fundraising
export { default as FundraiserBar } from '../src/components/FundraiserBar';
export { default as DonationRow } from '../src/components/DonationRow';

// ── Atmosphere
export { default as Waterline } from '../src/components/Waterline';
export { default as FlushCascade } from '../src/components/FlushCascade';
export { default as TileParallax } from '../src/components/TileParallax';

// ── Loading
export { Skeleton, FeedRowSkeleton, StatCardSkeleton } from '../src/components/Skeleton';
export { default as HomeSkeleton } from '../src/components/HomeSkeleton';

// ── Notices
export { default as FirstFlushNote } from '../src/components/FirstFlushNote';

// ── Providers
// Not cards of their own, but they must be in the bundle so `cfg.provider` can
// resolve them by name — every component below the fold reads at least one of
// these contexts. SquishRoot is the composition of all four, in layout.tsx's
// order, and is what cfg.provider actually points at.
export { SquishRoot } from './preview-root';
export { ThemeProvider } from '../src/lib/theme-context';
export { SoundProvider } from '../src/lib/sound-context';
export { AuthProvider } from '../src/lib/auth-context';
export { CascadeProvider } from '../src/lib/cascade-context';
