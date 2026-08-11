'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
// From the leaf module rather than from '@/lib/api-client', which re-exports
// it: that module imports the AT Protocol SDK at its top, and this component is
// rendered by the feed, so importing the constant from there would put ~130 kB
// of SDK into the feed's initial bundle. `ReactionBar` and `ReplyThread` take
// it from the same place for the same reason. It is the same constant.
import { SCOPE_UPGRADE_REQUIRED } from '@/lib/scope-error';
import {
  RENDERABLE_REACTION_EMOJIS,
  REACTION_EMOJI_LABELS,
  DEFAULT_REACTION_EMOJI,
  isAllowedReactionEmoji,
  toReactionEmoji,
} from '@/lib/reaction-emoji';
import type { ReactionEmoji } from '@/lib/reaction-emoji';
import { useCompactViewport } from '@/lib/useCompactViewport';
import { usePreferences } from '@/lib/preferences-context';
import { useSignInHref } from '@/lib/useSignInHref';
import EmojiDial from './EmojiDial';
import type {
  HydratedReaction,
  HydratedReply,
  InteractionCounts,
  StrongRef,
} from '@/lib/types/interactions';
import ReactionBar from './ReactionBar';
import ReplyThread from './ReplyThread';
import { Skeleton } from './Skeleton';
import styles from './EngagementDrawer.module.css';

interface EngagementDrawerProps {
  /** The flush everything in here points at. */
  subject: StrongRef;
  /** `null` is "we could not ask", not "nothing here" — see §4 of the spec. */
  counts: InteractionCounts | null;
  /** In tree order from `/api/flush/replies`; passed through untouched. */
  replies: HydratedReply[];
  loading?: boolean;
  signedIn: boolean;
  /** Needed for the delete control on the viewer's own replies, and to keep the
   *  viewer from being named twice in the reactor line. */
  viewerDid?: string | null;
  myReactionUri: string | null;
  myEmoji: string | null;
  onReact: (emoji: ReactionEmoji) => void | Promise<void>;
  onUnreact: () => void | Promise<void>;
  onReply: (text: string, emoji: string | undefined, parent: StrongRef) => Promise<void>;
  onDeleteReply?: (uri: string) => Promise<void>;
  /**
   * The reaction write's error.
   *
   * Reply failures do not arrive here: `onReply` rejects, and `ReplyThread`
   * catches that itself so it can keep the draft in the box and explain. The
   * parent only has to hold an error for the reaction path, which is
   * fire-and-forget.
   */
  error?: string | null;
  /**
   * ADDED to the props in the brief, and optional so nothing breaks without it.
   *
   * The brief asks for a line naming who reacted — "🚽 you, @dame.is and 4
   * others" — but `counts.byEmoji` is `{ emoji, count }[]` and carries no
   * identity at all, so no name except the viewer's own can be derived from the
   * props as listed. `/api/flush/reactions?uri=` already returns exactly this
   * array, hydrated with handles, and the drawer only opens on a tap, so the
   * page can fetch it then rather than for every row in the feed.
   *
   * Left out, the line degrades to "🚽 you and 4 others" from the counts alone.
   */
  reactors?: HydratedReaction[];
  /**
   * Drop the tray: no surface of its own, no padding, no lift.
   *
   * The tray is what makes this an object rather than a list — a --panel-2 card
   * at --r-lg on --sh-1 — and on the permalink page, where the drawer sits
   * straight on the wall, it is doing that job. Inside `FlushSheet` it is not:
   * the sheet is --panel-2 too, so the tray restates the surface it is already
   * on and its padding lands as a 16px band of the panel's own colour, drawn
   * just far enough off by the sheen underneath to read as a frame nobody
   * asked for. Every card inside it is then inset twice — once by the sheet,
   * again by the tray — which is what makes them look sunk into a border.
   *
   * Flat, the reel and the reply card are raised out of the sheet's own
   * surface, which is what the sheet's stylesheet says they are.
   */
  flat?: boolean;
}

/** Emoji shown in front of the reactor line, most-used first. */
const MAX_GLYPHS = 3;

/** People named outright, the viewer included, before "and N others" takes over. */
const MAX_NAMES = 3;

/** Enough of a DID to tell two reactors apart without wrapping the line. */
const DID_VISIBLE_CHARS = 18;

/**
 * Handles are 253 characters at the outside, and this one sits in a sentence
 * beside two others. Long ones are cut rather than allowed to push the whole
 * line onto a third row.
 */
const MAX_NAME_CHARS = 32;

/** Anything off the wire can be absent, negative or NaN; a count cannot. */
function safeCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * Pinned to en-US, as every other formatted number in this app is: the string
 * is produced once during SSR and again while hydrating, and a host-locale
 * `toLocaleString()` groups digits differently between the two, which React
 * reports as a mismatch and recovers from by throwing the markup away.
 */
function formatCount(count: number): string {
  return count.toLocaleString('en-US');
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/**
 * What to call one reactor, as plain text.
 *
 * Deliberately not `ReplyThread`'s `linkableHandle`: that function decides
 * whether a handle is safe to interpolate into a `/profile/<handle>` URL, and
 * nothing here is a link. Only the two cases that would be *wrong* to print are
 * excluded — an empty handle, and the reserved `.invalid` TLD that atproto
 * tooling stores for a handle which failed bidirectional verification, which is
 * a claim rather than an identity and must not be shown as one.
 */
function nameOf(reaction: HydratedReaction): string {
  const handle =
    typeof reaction.authorHandle === 'string' ? reaction.authorHandle.trim().replace(/^@/, '') : '';
  if (handle !== '' && !handle.toLowerCase().endsWith('.invalid')) {
    return `@${truncate(handle, MAX_NAME_CHARS)}`;
  }
  const did = typeof reaction.authorDid === 'string' ? reaction.authorDid : '';
  return did === '' ? 'someone' : truncate(did, DID_VISIBLE_CHARS);
}

/**
 * "a", "a and b", "a, b and c" — no serial comma, matching the voice of the
 * rest of the app's copy.
 */
function joinNames(names: readonly string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The reaction panel and the conversation, in one place.
 *
 * It owns neither the row it expands inside nor the state that opens it: the
 * page holds both, which is what lets the same component serve the feed, a
 * profile and the permalink page. Everything here is composition —
 * `ReactionBar` in full mode and `ReplyThread` — plus the one thing a feed row
 * had no space for, which is a sentence naming who reacted.
 */
export default function EngagementDrawer({
  subject,
  counts,
  replies,
  loading = false,
  signedIn,
  viewerDid = null,
  myReactionUri,
  myEmoji,
  onReact,
  onUnreact,
  onReply,
  onDeleteReply,
  error = null,
  reactors = [],
  flat = false,
}: EngagementDrawerProps) {
  // Sign-in prompts come back to the page they were pressed on.
  const signInHref = useSignInHref();
  const viewerReacted = typeof myReactionUri === 'string' && myReactionUri !== '';

  /**
   * The dial, and who gets one.
   *
   * A phone with somebody signed in gets the dial *as* the picker — not behind
   * a chip, not under the reel, in place of it. It used to open from the "+23"
   * chip on the end of a row of eight, which meant the sheet led with a block
   * of small round targets and kept the good control out of sight; the dial is
   * the thing worth reaching for and it is what is there now.
   *
   * The other two cases keep the reel, and for different reasons. A pointer
   * keeps it because nothing a dial does beats clicking the emoji you wanted.
   * A signed-out phone keeps it because every chip in it is a link to the login
   * page and a dial has nowhere to send anybody — and because with no reaction
   * to make, what is left of that row is the tally, which is worth reading.
   */
  const compact = useCompactViewport();
  const dialIsPicker = compact && signedIn;

  /** What is under the lens, which is not yet a reaction — see `commitFromDial`. */
  const [aim, setAim] = useState<ReactionEmoji>(DEFAULT_REACTION_EMOJI);

  /**
   * The dial's palette: the reaction set minus anything switched off in
   * /settings, plus the viewer's own reaction if that is one of them.
   *
   * The exception is the same one the edit sheet makes, for the same reason.
   * Pressing your reaction again is how you take it back, so a dial that could
   * not reach it would be a reaction nobody could remove — and unlike the reel,
   * which can fall back to a chip, the dial is the only picker on a phone.
   */
  const { preferences, reactionEmojis } = usePreferences();
  const dialEmojis: readonly ReactionEmoji[] = (() => {
    const mine = typeof myEmoji === 'string' && isAllowedReactionEmoji(myEmoji)
      ? myEmoji
      : null;
    if (!mine || reactionEmojis.some((emoji) => emoji === mine)) return reactionEmojis;
    const visible = new Set<string>(reactionEmojis);
    // Renderable rather than offered: the reaction being reached for here can
    // be a retired 🎉, and on a phone this dial is the only picker there is —
    // a glyph it cannot reach is a reaction with no way back off the flush.
    return RENDERABLE_REACTION_EMOJIS.filter(
      (emoji) => visible.has(emoji) || emoji === mine,
    );
  })();

  // Aimed at the viewer's own reaction when they have one, so the dial arrives
  // on the emoji they would press again to take it back rather than on 🚽. Keyed
  // to the flush as well: one drawer now serves every flush the sheet opens, and
  // left alone it would arrive over a stranger's flush still pointing at the
  // emoji chosen for the last one.
  //
  // With no reaction of their own to aim at, the start is 🚽 or a draw from the
  // palette, depending on the setting — the same choice the composer offers,
  // kept separate from it because reacting and posting are different habits and
  // the reaction dial's fixed start is the one the take-back rule above makes
  // meaningful.
  useEffect(() => {
    const mine = typeof myEmoji === 'string' && isAllowedReactionEmoji(myEmoji);
    if (mine) {
      setAim(toReactionEmoji(myEmoji));
      return;
    }
    setAim(
      preferences.randomizeReactionEmoji
        ? dialEmojis[Math.floor(Math.random() * dialEmojis.length)]
        : // A `value` the dial cannot find is one it declines to move to, so
          // the fixed start falls back when 🚽 is switched off.
          (dialEmojis.find((emoji) => emoji === DEFAULT_REACTION_EMOJI) ?? dialEmojis[0]),
    );
    // `myEmoji` and the palette deliberately absent: this is the dial's
    // starting position, and re-seating it every time the viewer reacts would
    // drag the lens back off whatever they had just spun to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject.uri]);

  const commitFromDial = (emoji: string) => {
    const chosen = toReactionEmoji(emoji);
    // Pressing the one you already have means the same here as pressing it in
    // the reel: take it back.
    if (viewerReacted && myEmoji === chosen) void onUnreact();
    else void onReact(chosen);
  };

  // Per-emoji tallies are filtered, not trusted, exactly as `ReactionBar`
  // filters them: `byEmoji` is assembled from records in other people's repos,
  // where the emoji field is whatever that author's client wrote.
  const tally = new Map<string, number>();
  for (const entry of counts?.byEmoji ?? []) {
    if (entry && typeof entry.emoji === 'string' && isAllowedReactionEmoji(entry.emoji)) {
      tally.set(entry.emoji, safeCount(entry.count));
    }
  }
  // Nothing has broken the total down yet. When the page has fetched the
  // reactions themselves they carry the same information one record at a time,
  // so the glyphs can be built from those instead.
  if (tally.size === 0) {
    for (const reaction of reactors) {
      if (!reaction || typeof reaction.emoji !== 'string') continue;
      if (!isAllowedReactionEmoji(reaction.emoji)) continue;
      tally.set(reaction.emoji, (tally.get(reaction.emoji) ?? 0) + 1);
    }
  }

  const glyphs = Array.from(tally.entries())
    // By count, then by glyph so equal counts do not shuffle between renders.
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_GLYPHS)
    .map(([emoji]) => emoji);
  // Nothing is broken down yet, but the viewer knows of at least their own.
  if (glyphs.length === 0 && typeof myEmoji === 'string' && isAllowedReactionEmoji(myEmoji)) {
    glyphs.push(myEmoji);
  }

  /**
   * Who reacted, the viewer first.
   *
   * One person can leave several reactions — three records in one repo — so the
   * unit of this sentence is the distinct DID, not the record. The viewer is
   * named from their own state rather than from the fetched list, because the
   * list comes from Constellation and lags their own write by seconds; their
   * DID goes into the same set so that when the index does catch up they are
   * not named twice.
   */
  const names: string[] = [];
  const people = new Set<string>();
  const knowsViewer = typeof viewerDid === 'string' && viewerDid !== '';
  if (viewerReacted) {
    names.push('you');
    if (knowsViewer) people.add(viewerDid);
  }
  // Without the viewer's DID there is no way to tell which fetched reaction is
  // theirs, and the sentence would name them twice — "you, @me.bsky.social and
  // 3 others". Every caller has it (it is the same value `ReplyThread` needs
  // for the delete control), so this is a guard rather than a mode: the line
  // falls back to the counts, which cannot be wrong about who anybody is.
  for (const reaction of viewerReacted && !knowsViewer ? [] : reactors) {
    if (!reaction || typeof reaction.authorDid !== 'string' || reaction.authorDid === '') continue;
    if (people.has(reaction.authorDid)) continue;
    people.add(reaction.authorDid);
    if (names.length < MAX_NAMES) names.push(nameOf(reaction));
  }

  // `counts.reactors` is distinct DIDs per the index. It can be behind the list
  // (a reaction it has not indexed) or ahead of it (a reactor whose PDS did not
  // answer within the hydration budget), so the sentence takes whichever is
  // larger and never claims fewer people than it has just named. When the
  // viewer has reacted and the index has not seen it, the count understates by
  // one for a few seconds — the direction that cannot invent a reactor.
  const knownPeople = Math.max(people.size, viewerReacted ? 1 : 0);
  const totalPeople = Math.max(safeCount(counts?.reactors), knownPeople);
  const others = Math.max(0, totalPeople - names.length);

  const parts = [...names];
  if (others > 0) parts.push(`${formatCount(others)} ${others === 1 ? 'other' : 'others'}`);
  // With nobody named, "6 others" has no-one to be other than — and the count
  // is already in `ReactionBar`'s own summary a line above, so the sentence is
  // dropped rather than reworded.
  const sentence = names.length > 0 ? joinNames(parts) : null;

  /**
   * A placeholder only where a sentence could actually land.
   *
   * Either the counts have not arrived at all, or they have arrived and say
   * somebody reacted while no name has resolved yet. Most flushes in the feed
   * have no reactions, and on those a placeholder would promise a line that is
   * never going to appear — so a known zero renders nothing at all.
   */
  const showPlaceholder = sentence === null && loading && (counts === null || totalPeople > 0);

  const isScopeUpgrade = error === SCOPE_UPGRADE_REQUIRED;
  /**
   * The scope notice is stated once, here, for both halves of the drawer.
   *
   * `ReactionBar` and `ReplyThread` each render their own version of it, and
   * the same expired grant described twice — once about reactions, once about
   * replies — reads as two separate faults with two separate fixes. There is
   * one fix. Any other error is handed to `ReactionBar`, which puts it beside
   * the wells the press came from.
   */
  const barError = isScopeUpgrade ? null : error;

  return (
    <div className={`${styles.drawer} ${flat ? styles.flat : ''}`}>
      <div className={styles.reactions}>
        {dialIsPicker && (
          <div className={styles.dialTray}>
            <div className={styles.dialHead}>
              <span className={styles.dialName}>{REACTION_EMOJI_LABELS[aim]}</span>
              {/* What this one already has, so spinning past an emoji says how
                  many people got there first. The reel used to carry these on
                  the chips themselves and the dial has no room beside a glyph
                  for a number. */}
              {(tally.get(aim) ?? 0) > 0 && (
                <span className={styles.dialTally}>
                  {formatCount(tally.get(aim) ?? 0)}
                </span>
              )}
            </div>

            <EmojiDial
              emojis={dialEmojis}
              labels={REACTION_EMOJI_LABELS}
              value={aim}
              onChange={(emoji) => setAim(toReactionEmoji(emoji))}
              onCommit={commitFromDial}
              activeEmoji={typeof myEmoji === 'string' ? myEmoji : null}
              label="Spin to a reaction"
            />

            {/* The dial's own lens is tappable and does the same thing. This is
                here because a target you have to know about is not a target:
                the button says out loud what the emoji under the lens will do. */}
            <button type="button" className={styles.dialCommit} onClick={() => commitFromDial(aim)}>
              {viewerReacted && myEmoji === aim ? 'Take back' : 'React with'}{' '}
              <span aria-hidden="true">{aim}</span>
            </button>
          </div>
        )}

        <ReactionBar
          subject={subject}
          counts={counts}
          myReactionUri={myReactionUri}
          myEmoji={myEmoji}
          onReact={onReact}
          onUnreact={onUnreact}
          signedIn={signedIn}
          error={barError}
          // With the dial standing in as the picker there is no second one to
          // draw. What is left of the bar is its readout, which the dial does
          // not duplicate.
          showPicker={!dialIsPicker}
        >
          {/* Passed in rather than rendered beside the bar: it belongs in the
              same padded readout as the count it elaborates on, and that panel
              is `ReactionBar`'s, drawn under the reel it reads out. The line is
              built here because it is assembled from hydrated reactor records,
              which `ReactionBar` is not given. */}
          {sentence !== null ? (
            <p className={styles.reactors}>
              {glyphs.length > 0 && (
                <span className={styles.glyphs} aria-hidden="true">
                  {glyphs.map((glyph) => (
                    <span key={glyph} className={styles.glyph}>
                      {glyph}
                    </span>
                  ))}
                </span>
              )}
              <span className={styles.names}>
                {/* The glyphs are decoration here — the emoji and their tallies
                    are already on the buttons above — so the sentence is given
                    the verb they carry visually. */}
                <span className={styles.visuallyHidden}>Reacted by </span>
                {sentence}
              </span>
            </p>
          ) : showPlaceholder ? (
            // Placeholders, never a spinner. Silent: `ReactionBar` is already
            // announcing "Loading reaction counts" from the same block, and two
            // live regions saying the same thing talk over each other.
            <p className={styles.reactors} aria-hidden="true">
              <span className={styles.glyphs}>
                <Skeleton width="28px" height="28px" radius="50%" />
              </span>
              <Skeleton width="11rem" height="0.9rem" />
            </p>
          ) : null}
        </ReactionBar>

      </div>

      <div className={styles.thread}>
        <ReplyThread
          root={subject}
          replies={replies}
          loading={loading}
          signedIn={signedIn}
          onReply={onReply}
          onDelete={onDeleteReply}
          viewerDid={viewerDid}
          // Deliberately not `error`: that prop is the reaction write's, and
          // `ReplyThread` surfaces its own failures from the rejected `onReply`
          // promise. Passing it through would print a failed reaction over the
          // composer as though the reply had failed.
          error={null}
        />
      </div>

      {/* Rendered whether or not it has anything in it, per the convention in
          the rest of these components: a live region created in the same commit
          as its first message is usually not announced at all. (The drawer
          mounting on tap is the one case that cannot be helped — the region
          arrives with the panel.) */}
      <div role="status">
        {isScopeUpgrade && (
          <div className={styles.notice}>
            <p className={styles.noticeTitle}>
              <span aria-hidden="true">🔑</span> Sign out and back in to enable reactions and
              replies
            </p>
            <p className={styles.noticeBody}>
              Reactions and replies are new, and permission to write them is fixed when you sign in.
              Your session predates them, so your server is refusing to store one until you
              authorise again. Nothing you have posted is affected.
            </p>
            <Link href={signInHref} className={styles.noticeLink}>
              Sign in again
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
