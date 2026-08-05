'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import Image from 'next/image';
import styles from './Entrance.module.css';
import { useSound } from '@/lib/sound-context';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';
import { fetchJson, isAbortError } from '@/lib/fetch-json';
import EntranceNote from './EntranceNote';
import LiveOdometer from './LiveOdometer';
import { useEntranceConfig } from '@/lib/useEntranceConfig';
import {
  decorationsFor,
  markEntranceSeen,
  readDoorOverrides,
  shouldShowEntrance,
  type Decoration,
  type DoorStyle,
  type EntranceSnapshot,
} from '@/lib/entrance';

/**
 * The first-visit entrance: a door over the feed, once.
 *
 * The feed is mounted and laid out underneath the whole time. That is the
 * design, not an implementation detail — this is a lid, not a loading screen,
 * so nothing shifts when it lifts and a visitor who taps `skip` is looking at
 * a page that was already finished.
 *
 * Nothing renders until an effect has read localStorage, which would normally
 * mean a frame of bare feed before the door lands. It does not, because a
 * blocking script in <head> has already stamped `data-entrance="pending"` on
 * <html> and globals.css paints an opaque ground over the page from that
 * attribute alone. This component takes the cover over and clears it.
 *
 * What the door looks like, whether it opens and what is taped to it come from
 * a record in the site account's repo, baked into the build and re-checked on
 * mount. See lib/useEntranceConfig.
 *
 * Passing `preview` drives it from a given snapshot instead and skips every
 * storage check, which is how /admin shows the real thing rather than a
 * drawing of it.
 */

/** The sequence, in milliseconds from the knock. */
const BEATS = {
  /** The second rap. A double knock is one gesture, not two. */
  second: 165,
  /** Public doors only: somebody inside slides the bolt. Before the latch. */
  bolt: 420,
  latch: 620,
  swing: 780,
  through: 1540,
  /** How long the corridor takes to fade once the frame has gone. */
  clear: 2060,
} as const;

/** How many pieces of grit come off one knock. */
const GRIT = 9;

const PROMPTS: Record<DoorStyle, [string, string]> = {
  /* Unoccupied, and the joke is that you knock at an empty bathroom anyway. */
  oak: ['Nobody’s in there.', 'Knock anyway.'],
  paint: ['Nobody’s in there.', 'Knock anyway.'],
  /* This one has a bolt on it reading OCCUPIED, and it is telling the truth. */
  public: ['Occupied.', 'Knock and see.'],
};

/* A shut door says one thing and the sign says the rest. */
const CLOSED_PROMPT: [string, string] = ['The bathroom is shut.', 'Knock if you like.'];

const STYLE_CLASS: Record<DoorStyle, string> = {
  oak: styles.oak,
  paint: styles.paint,
  public: styles.publicDoor,
};

/* ==========================================================================
   What is on the wall

   The corridor was two empty planes with a door in the middle, which reads as
   unfinished rather than as quiet. A hallway outside a bathroom has things on
   it: a notice board somebody keeps up to date, and something framed.

   Both are scenery, not UI. They are `aria-hidden` and nothing in them is
   clickable, because the whole overlay is one tap target — a link on the wall
   would be a hole in "click anywhere to knock", and every number here is on
   /stats already, spelled out properly, on a page that is not a lid.
   ========================================================================== */

/** Slips on the cork board. Five fits the frame without crowding the pins. */
const BOARD_ROWS = 5;

/** Bars on the chart. The tail of the series, so it ends at this month. */
const BOARD_BARS = 9;

type Leader = { did: string; count: number; handle?: string };
type Month = { date: string; count: number };

type StatsPayload = {
  totalCount?: number;
  leaderboard?: Leader[];
  chartData?: Month[];
};

/**
 * `2025-03` or `2025-03-01` to `Mar`.
 *
 * Parsed by hand rather than through `new Date(string)`: a bare `YYYY-MM-DD`
 * is parsed as UTC and then printed in local time, which in any negative
 * offset moves the first of the month back into the one before it — the chart
 * would be labelled a month early for everybody west of Greenwich.
 */
function monthLabel(date: string): string {
  const [year, month] = date.split('-');
  const index = Number(month) - 1;
  if (!year || Number.isNaN(index) || index < 0 || index > 11) return '';
  return new Date(Number(year), index, 1).toLocaleDateString('en-US', { month: 'short' });
}

export default function Entrance({
  preview,
  onPreviewEnd,
  standalone = false,
}: {
  /** Drive from these settings and skip every storage check. /admin only. */
  preview?: EntranceSnapshot;
  onPreviewEnd?: () => void;
  /**
   * This IS the page — app/closed, where the middleware sends everything while
   * the site is shut. It shows regardless of what the settings say, because by
   * the time a browser is looking at this route the decision has been made
   * upstream and a component that changed its mind here would flash the door
   * away over a blank page.
   */
  standalone?: boolean;
} = {}) {
  const { play } = useSound();
  const published = useEntranceConfig();
  const snapshot = preview ?? published;
  const { config, note } = snapshot;

  const [open, setOpen] = useState(false);
  const [door, setDoor] = useState<DoorStyle>(config.door);
  const [deco, setDeco] = useState<Decoration[]>(() => decorationsFor(snapshot));
  /** A door with no way through it: shut, or standing in for the whole page. */
  const locked = standalone || config.closed;
  /* Set once a shut door has been knocked on. It is what puts the way in under
     the sign — the visitor has read it by then, which is the whole point of a
     gate that is soft. */
  const [refused, setRefused] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  /* What is hanging on the corridor wall. Desktop only, and only once it has
     arrived — see the boards below. */
  const [leaders, setLeaders] = useState<Leader[]>([]);
  const [months, setMonths] = useState<Month[]>([]);
  const [reading, setReading] = useState(false);
  /* Cumulative: once a beat is on it stays on, so one class list describes the
     whole sequence and there is no state machine to get out of order. */
  const [going, setGoing] = useState(false);
  const [vacant, setVacant] = useState(false);
  const [unlatched, setUnlatched] = useState(false);
  const [opening, setOpening] = useState(false);
  const [through, setThrough] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  /* The way-in button needs to call knock(), and knock() is declared after the
     markup it is called from. A ref rather than reordering: the alternative is
     a useCallback whose dependency list includes the thing that renders it. */
  const knockRef = useRef<(x: number, y: number) => void>(() => {});
  const timers = useRef<number[]>([]);
  const knocked = useRef(false);

  useBodyScrollLock(open);

  /* Does this visit get a door? Decided on mount, after hydration — the server
     cannot know, which is what the blocking script is for.
     
     It runs again if the published settings change under it, because the one
     change that has to reach somebody already looking at the page is the tape
     going up: a visitor mid-scroll when the site closes gets the door on the
     next render rather than on the next navigation. `open` guards the other
     direction, so a door already up is never yanked away by a poll. */
  useEffect(() => {
    if (preview) {
      setOpen(true);
      return;
    }
    if (open) return;
    if (standalone) {
      setOpen(true);
      return;
    }
    if (!shouldShowEntrance(config.closed)) {
      document.documentElement.removeAttribute('data-entrance');
      return;
    }
    setOpen(true);
  }, [preview, open, standalone, config.closed]);

  /* Settings win, and the query string wins over settings. The overrides exist
     so a change can be looked at before it is published. */
  useEffect(() => {
    const { style, deco: stuck } = readDoorOverrides(
      typeof window === 'undefined' ? '' : window.location.search,
      locked,
    );
    setDoor(style ?? config.door);
    setDeco(stuck ?? decorationsFor(snapshot));
  }, [config.door, snapshot, locked]);

  /* The count on the plate, and what is hanging either side of the door.
     Deliberately not awaited: the door opens on its own schedule and a slow
     stats response must never be able to hold it shut. If it lands late the
     plate simply never shows a number and the wall stays bare.

     One request for all three. /api/bluesky/stats already answers with the
     leaderboard and the monthly counts alongside the total, so the boards cost
     nothing over the number that was being fetched here anyway. */
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetchJson<StatsPayload>('/api/bluesky/stats', {
      signal: controller.signal,
    })
      .then((data) => {
        if (typeof data.totalCount === 'number') setTotal(data.totalCount);
        if (Array.isArray(data.leaderboard)) {
          setLeaders(
            data.leaderboard
              .filter((row): row is Leader => typeof row?.count === 'number')
              .slice(0, BOARD_ROWS),
          );
        }
        if (Array.isArray(data.chartData)) {
          setMonths(data.chartData.filter((row): row is Month => typeof row?.count === 'number'));
        }
      })
      .catch((error) => {
        if (!isAbortError(error)) {
          /* A door with no number on its plate is a door. */
        }
      });
    return () => controller.abort();
  }, [open]);

  const clearTimers = useCallback(() => {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
  }, []);

  const after = useCallback((ms: number, fn: () => void) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);

  /** Take the door away and give the page back. */
  const finish = useCallback(() => {
    clearTimers();
    if (preview) {
      setOpen(false);
      onPreviewEnd?.();
      return;
    }
    markEntranceSeen();
    setOpen(false);
    /* One soft rise on <main> as the overlay clears. The feed has its own
       loading states and re-springing every row would fight them; a single
       motion on the column is the handoff without the argument. */
    document.documentElement.setAttribute('data-entrance', 'landing');
    window.setTimeout(() => {
      document.documentElement.removeAttribute('data-entrance');
    }, 700);
  }, [clearTimers, preview, onPreviewEnd]);

  /**
   * Skip, and Escape.
   *
   * Not an instant unmount: cutting the door out of the frame is more
   * startling than the door was. It jumps to the last beat — the frame scales
   * past the camera, which is the same exit the sequence ends on — and clears
   * 420ms later.
   */
  const skip = useCallback(() => {
    clearTimers();
    knocked.current = true;
    setReading(false);
    setGoing(true);
    setThrough(true);
    window.setTimeout(finish, 420);
  }, [clearTimers, finish]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  /* Escape closes the note if one is open, and skips the door otherwise. */
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (reading) setReading(false);
      else if (!locked) skip();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, reading, skip, locked]);

  /**
   * One impact, drawn at the point of contact.
   *
   * Imperative rather than React state: nine bits of grit with randomised
   * vectors are nine renders and nine keys for something that is gone in six
   * hundred milliseconds and never reads by anybody. The nodes remove
   * themselves.
   */
  const impact = useCallback((x: number, y: number) => {
    const stage = stageRef.current;
    if (!stage) return;

    const add = (className: string, vars?: CSSProperties) => {
      const node = document.createElement('span');
      node.className = className;
      node.style.left = `${x}px`;
      node.style.top = `${y}px`;
      if (vars) Object.assign(node.style, vars);
      stage.appendChild(node);
      window.setTimeout(() => node.remove(), 1400);
    };

    add(`${styles.imp} ${styles.ring}`);
    add(`${styles.imp} ${styles.ring} ${styles.ringSlow}`);
    add(`${styles.imp} ${styles.bloom}`);

    /* Unequal speeds and distances. An even starburst is a firework; this is
       dust coming off a painted surface somebody just hit. */
    for (let i = 0; i < GRIT; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const distance = 26 + Math.random() * 60;
      add(`${styles.imp} ${styles.grit}`, {
        '--gx': `${(Math.cos(angle) * distance).toFixed(1)}px`,
        '--gy': `${(Math.sin(angle) * distance).toFixed(1)}px`,
        '--gd': `${(420 + Math.random() * 420).toFixed(0)}ms`,
      } as CSSProperties);
    }
  }, []);

  /**
   * One press, two knocks, and then the door.
   *
   * The second rap lands 165ms behind the first and never in quite the same
   * place, which is the difference between a double knock and one sound
   * played twice.
   */
  const knock = useCallback(
    (x: number, y: number) => {
      if (knocked.current) return;

      if (locked) {
        /* Knock all you like. The sign jolts, the knuckle leaves a mark, and
           the door stays shut — there is no beat after this one and no button
           underneath. Whoever closed the site carries a cookie past the
           middleware instead; see lib/entrance. */
        setRefused(true);
        impact(x, y);
        play('knock');
        window.setTimeout(() => {
          impact(x + (Math.random() * 24 - 12), y + (Math.random() * 20 - 10));
          play('knock');
        }, BEATS.second);
        /* Re-armed, so the next knock lands too. A door that could only be
           knocked on once would read as broken rather than as shut. */
        window.setTimeout(() => setRefused(false), 900);
        return;
      }

      knocked.current = true;
      setGoing(true);
      impact(x, y);
      play('knock');

      after(BEATS.second, () => {
        impact(x + (Math.random() * 24 - 12), y + (Math.random() * 20 - 10));
        play('knock');
      });
      if (door === 'public') {
        after(BEATS.bolt, () => {
          setVacant(true);
          play('bolt');
        });
      }
      after(BEATS.latch, () => {
        setUnlatched(true);
        play('latch');
      });
      after(BEATS.swing, () => {
        setOpening(true);
        play('swing');
      });
      after(BEATS.through, () => {
        setThrough(true);
        play('drop');
      });
      after(BEATS.clear, finish);
    },
    [after, locked, door, finish, impact, play],
  );

  /* Kept current so the way-in button, which renders above this in the file,
     can fire the same knock without a dependency cycle. */
  useEffect(() => {
    knockRef.current = knock;
  }, [knock]);

  /* Anywhere on the slab counts. The ring says where to aim; it does not
     define the target, and missing it by 20px should not do nothing. */
  const onStagePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (knocked.current || reading) return;
      const target = event.target as HTMLElement;
      if (target.closest('button') && !target.closest(`.${styles.knock}`)) return;
      const box = event.currentTarget.getBoundingClientRect();
      knock(event.clientX - box.left, event.clientY - box.top);
    },
    [knock, reading],
  );

  if (!open) return null;

  /* The beats, on their own. The corridor needs them too — the light on the
     floor answers the latch — but it must NOT also take .doorway, which
     carries the door's own size on desktop and would collapse the room to
     door-shaped. That is exactly the bug this split exists to prevent. */
  const stateClass = [
    going ? styles.going : '',
    vacant ? styles.vacant : '',
    unlatched ? styles.unlatched : '',
    opening ? styles.opening : '',
    through ? styles.through : '',
    reading ? styles.reading : '',
    refused ? styles.refused : '',
  ]
    .filter(Boolean)
    .join(' ');

  const stageClass = `${styles.doorway} ${STYLE_CLASS[door]} ${stateClass}`;

  const [big, small] = locked ? CLOSED_PROMPT : PROMPTS[door];
  const isPublic = door === 'public';
  const showNote = deco.includes('note') && note !== null;

  return (
    <div
      className={`${styles.overlay} ${through ? styles.gone : ''}`}
      /* Not a dialog: there is nothing to fill in and nothing to choose. It is
         a curtain over content that already exists, and the one thing it wants
         announcing is what to do with it. */
      role="presentation"
      onPointerUp={onStagePointerUp}
    >
      <div className={`${styles.room} ${stateClass}`}>
        <div className={styles.wall} aria-hidden="true" />
        <div className={styles.floor} aria-hidden="true" />
        <div className={styles.pool} aria-hidden="true" />

        {/* Rendered only once there is something to put on them. A frame that
            appears empty and fills in a beat later is a loading state, and the
            wall was bare a moment ago anyway — better it stays bare until
            there is a board, then the board arrives whole. */}
        {leaders.length > 0 && (
          <div className={`${styles.board} ${styles.cork}`} aria-hidden="true">
            <span className={styles.boardTitle}>Top flushers</span>
            <ol className={styles.slips}>
              {leaders.map((row, index) => (
                <li key={row.did} className={styles.slip}>
                  <span className={styles.pin} />
                  <span className={styles.who}>
                    {row.handle ? `@${row.handle}` : `#${index + 1}`}
                  </span>
                  <span className={styles.tally}>{row.count.toLocaleString('en-US')}</span>
                </li>
              ))}
            </ol>
          </div>
        )}

        {months.length > 1 && <ChartBoard months={months} />}

        <div className={stageClass} ref={stageRef}>
          <div className={styles.jamb}>
            <div className={styles.lining} />
            <div className={styles.door}>
              <div className={styles.doorEdge} />
              {!isPublic && (
                <>
                  <div className={`${styles.panel} ${styles.panelUpper}`} />
                  <div className={`${styles.panel} ${styles.panelLower}`} />
                </>
              )}
              {/* What a public door has and a house door does not: a louvre to
                  vent the room, and a steel kick plate that has been shoved
                  open by a foot for years. Both live in the bottom half, which
                  is otherwise a blank sheet of slab on this face — the panelled
                  doors have joinery down there and this one had nothing.

                  Before everything else in the door so they paint underneath
                  the tape, the sign and the note. */}
              {isPublic && (
                <>
                  <span className={styles.vent} aria-hidden="true" />
                  <span className={styles.kick} aria-hidden="true" />
                </>
              )}
              {/* The public face used to carry a separate roll on a placard up
                  at eye height, with the plate down near the threshold. Two
                  objects saying one thing. The plate now takes the placard's
                  place and its roll, and there is only the one mark. */}
              <span className={styles.plate}>
                <span className={styles.pmark}>
                  <Image
                    className={styles.proll}
                    src="/flushes-roll.png"
                    alt=""
                    width={17}
                    height={19}
                    priority
                  />
                  <Image
                    className={styles.pwm}
                    src="/flushes-wordmark.png"
                    alt="Flushes"
                    width={74}
                    height={15}
                    priority
                  />
                </span>
                {/* The same odometer the about page runs, scaled down by the
                    --odo-size the plate sets. A hand-rolled number here would
                    be a second way of drawing the count, and the tiled one is
                    already the house way of drawing it. */}
                <LiveOdometer
                  value={total ?? 0}
                  label="flushes"
                  loading={total === null}
                />
              </span>

              {isPublic && (
                <span className={styles.occ} aria-hidden="true">
                  <span className={styles.occWin}>
                    <span className={styles.occStrip}>
                      <i className={styles.occRed}>OCCUPIED</i>
                      <i className={styles.occGreen}>VACANT</i>
                    </span>
                  </span>
                  <span className={styles.occNub} />
                </span>
              )}

              <span className={styles.lever} aria-hidden="true" />
              {!isPublic && <span className={styles.keyplate} aria-hidden="true" />}

              {deco.includes('tape') && (
                <>
                  <span className={`${styles.tape} ${styles.tapeA}`} aria-hidden="true" />
                  <span className={`${styles.tape} ${styles.tapeB}`} aria-hidden="true" />
                </>
              )}
              {deco.includes('oos') && (
                <span className={styles.oos}>
                  <b>{config.closedTitle}</b>
                  <span>{config.closedNote}</span>
                </span>
              )}
              {showNote && (
                <button
                  type="button"
                  className={styles.note}
                  aria-haspopup="dialog"
                  onPointerUp={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (!knocked.current) setReading(true);
                  }}
                >
                  <span className={styles.noteTitle}>{note.title}</span>
                  <span className={styles.noteLines} />
                  <span className={styles.noteCue}>tap to read</span>
                </button>
              )}

              <button type="button" className={styles.knock}>
                knock
              </button>
            </div>
          </div>

          <div className={styles.sill} aria-hidden="true" />
          <div className={styles.casing} aria-hidden="true" />
          <div className={styles.night} aria-hidden="true" />
          <div className={styles.spill} aria-hidden="true" />

          {showNote && (
            <>
              <div
                className={styles.noteScrim}
                onPointerUp={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  setReading(false);
                }}
              />
              <div
                className={styles.noteCard}
                role="dialog"
                aria-modal="true"
                aria-label={note.title}
                onPointerUp={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
              >
                <EntranceNote note={note} onClose={() => setReading(false)} />
              </div>
            </>
          )}
        </div>
      </div>

      <p className={styles.prompt}>
        <span className={styles.promptBig}>{big}</span>
        <span className={styles.promptSmall}>{small}</span>
      </p>

      {!locked && (
        <button
        type="button"
        className={styles.skip}
        onPointerUp={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          skip();
        }}
      >
        Skip
        </button>
      )}
    </div>
  );
}

/**
 * The framed one, on the other side of the door.
 *
 * The tail of the series rather than the whole of it: twelve bars across a
 * 250px frame is a comb, and the shape worth hanging on a wall is the recent
 * one. Its own component only because the peak has to be computed before the
 * bars can be drawn, and that is three statements the door does not need.
 */
function ChartBoard({ months }: { months: Month[] }) {
  const bars = months.slice(-BOARD_BARS);
  /* Never zero: an all-empty series would divide every bar by nothing. */
  const peak = Math.max(...bars.map((month) => month.count), 1);

  return (
    <div className={`${styles.board} ${styles.framed}`} aria-hidden="true">
      <span className={styles.boardTitle}>Flushes by month</span>
      <div className={styles.bars}>
        {bars.map((month) => (
          <i
            key={month.date}
            className={styles.bar}
            /* Floored at 4%, so a quiet month is a mark on the baseline rather
               than a gap the eye reads as missing data. */
            style={{ '--h': `${Math.max(4, (month.count / peak) * 100)}%` } as CSSProperties}
          />
        ))}
      </div>
      <span className={styles.axis}>
        <i>{monthLabel(bars[0].date)}</i>
        <i>{monthLabel(bars[bars.length - 1].date)}</i>
      </span>
    </div>
  );
}
