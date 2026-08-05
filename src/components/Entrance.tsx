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
import {
  markEntranceSeen,
  readDoorOverrides,
  shouldShowEntrance,
  type Decoration,
  type DoorStyle,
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

const STYLE_CLASS: Record<DoorStyle, string> = {
  oak: styles.oak,
  paint: styles.paint,
  public: styles.publicDoor,
};

export default function Entrance() {
  const { play } = useSound();
  const [open, setOpen] = useState(false);
  const [door, setDoor] = useState<DoorStyle>('paint');
  const [deco, setDeco] = useState<Decoration[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [reading, setReading] = useState(false);
  /* Cumulative: once a beat is on it stays on, so one class list describes the
     whole sequence and there is no state machine to get out of order. */
  const [going, setGoing] = useState(false);
  const [vacant, setVacant] = useState(false);
  const [unlatched, setUnlatched] = useState(false);
  const [opening, setOpening] = useState(false);
  const [through, setThrough] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const timers = useRef<number[]>([]);
  const knocked = useRef(false);

  useBodyScrollLock(open);

  /* Does this visit get a door? Decided once, on mount, after hydration — the
     server cannot know, which is what the blocking script is for. */
  useEffect(() => {
    if (!shouldShowEntrance()) {
      document.documentElement.removeAttribute('data-entrance');
      return;
    }
    const { style, deco: stuck } = readDoorOverrides(window.location.search);
    setDoor(style);
    setDeco(stuck);
    setOpen(true);
  }, []);

  /* The count on the plate. Deliberately not awaited: the door opens on its
     own schedule and a slow stats response must never be able to hold it
     shut. If it lands late the plate simply never shows a number. */
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetchJson<{ totalCount?: number }>('/api/bluesky/stats', {
      signal: controller.signal,
    })
      .then((data) => {
        if (typeof data.totalCount === 'number') setTotal(data.totalCount);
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
    markEntranceSeen();
    setOpen(false);
    /* One soft rise on <main> as the overlay clears. The feed has its own
       loading states and re-springing every row would fight them; a single
       motion on the column is the handoff without the argument. */
    document.documentElement.setAttribute('data-entrance', 'landing');
    window.setTimeout(() => {
      document.documentElement.removeAttribute('data-entrance');
    }, 700);
  }, [clearTimers]);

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
      else skip();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, reading, skip]);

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
    [after, door, finish, impact, play],
  );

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
  ]
    .filter(Boolean)
    .join(' ');

  const stageClass = `${styles.doorway} ${STYLE_CLASS[door]} ${stateClass}`;

  const [big, small] = PROMPTS[door];
  const isPublic = door === 'public';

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
              {isPublic && (
                <span className={styles.sign} aria-hidden="true">
                  <Image src="/flushes-roll.png" alt="" width={46} height={51} priority />
                </span>
              )}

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
                <span className={styles.odo}>
                  {total !== null && (
                    <>
                      <b>{total.toLocaleString('en-US')}</b> flushes
                    </>
                  )}
                </span>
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
                <span className={styles.oos} aria-hidden="true">
                  <b>Come back later</b>
                  <span>the plumbing, not the protocol</span>
                </span>
              )}
              {deco.includes('note') && (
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
                  <span className={styles.noteTitle}>What&rsquo;s new</span>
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

          {deco.includes('note') && (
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
                aria-label="What's new in Flushes"
                onPointerUp={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
              >
                <h2>What&rsquo;s new in 2.4</h2>
                <ul>
                  <li>
                    <b>Swipe to react.</b> Drag any flush sideways to put a
                    reaction on it. No menu, no long press.
                  </li>
                  <li>
                    <b>Streaks.</b> Counted off your own repo rather than our
                    index, so they survive us.
                  </li>
                  <li>
                    <b>Emoji trends.</b> What the internet&rsquo;s bathroom has
                    been feeling this week.
                  </li>
                </ul>
                <button
                  type="button"
                  className={styles.noteClose}
                  onClick={(event) => {
                    event.stopPropagation();
                    setReading(false);
                  }}
                >
                  Got it
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <p className={styles.prompt}>
        <span className={styles.promptBig}>{big}</span>
        <span className={styles.promptSmall}>{small}</span>
      </p>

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
    </div>
  );
}
