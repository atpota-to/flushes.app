'use client';

/**
 * The tail of a gesture that outlived the control it started on.
 *
 * Almost every control in this app acts when the finger comes off it, so by the
 * time anything moves, the gesture is over. The hold button is the exception:
 * it fires at the top of the fill, with the finger still down, and what it
 * fires closes the sheet the button was in. A few hundred milliseconds later
 * the finger lifts over a page that has changed underneath it.
 *
 * The browser finishes the gesture anyway. A touch that ends still sends the
 * compatibility `click`, and it is aimed by hit-testing where the finger came
 * up — not at whatever the press began on. On the composer that lands on the
 * feed, where the row's tap target is stretched across the whole head of the
 * card, so posting a flush would open a sheet for somebody else's flush. It is
 * the crispest kind of bug to hit and the hardest to attribute: the tap was
 * never made by anyone.
 *
 * So the click is swallowed. `click` alone, because it is the only compat event
 * with anything listening for it here — the compat mouse events do not generate
 * pointer events, so the row's swipe never sees this, and the feed's tap
 * targets are all click-driven.
 *
 * On `window`, in the capture phase, which is the first stop on the path: React
 * delegates from the root container and ButtonSounds listens on `document`, and
 * both are downstream of here. `stopImmediatePropagation` as well as
 * `stopPropagation`, so nothing else bound to `window` gets it either.
 */

/**
 * How long after the finger lifts to keep listening.
 *
 * The click follows the release in the same frame in current browsers, but the
 * gap is a browser's business and has historically been a lot longer. Wide
 * enough not to lose the slow ones; short enough that a deliberate second tap
 * cannot arrive first — that takes a fresh press, and the release that ends
 * this one always precedes it.
 */
const RELEASE_GRACE_MS = 700;

/**
 * How long to stay armed with the finger still down.
 *
 * A press always ends in `pointerup` or `pointercancel`, so this should never
 * be what disarms it. It is here so that a page which somehow never sees either
 * is left with a listener that expires rather than one that eats the next real
 * tap, and it is long because the whole point is to outlast a finger that is
 * simply resting on the glass.
 */
const ARMED_MAX_MS = 20_000;

/** The disarm for the currently armed swallow, if there is one. */
let disarm: (() => void) | null = null;

/**
 * Eat the click that ends the press happening right now.
 *
 * Call it at the moment a gesture commits to something that will move what is
 * under the finger. Safe to call twice: the second call replaces the first,
 * because two armed swallows would eat two taps and only one of them is a
 * phantom.
 */
export function swallowTapAfterRelease(): void {
  if (typeof window === 'undefined') return;

  disarm?.();

  let graceTimer = 0;
  let armedTimer = 0;

  const done = () => {
    window.clearTimeout(graceTimer);
    window.clearTimeout(armedTimer);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('pointerup', onRelease, true);
    window.removeEventListener('pointercancel', onRelease, true);
    if (disarm === done) disarm = null;
  };

  const onClick = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    done();
  };

  // Disarming is timed from the release rather than from here, because a finger
  // that stays down for another ten seconds still ends in a click that has to
  // go nowhere.
  const onRelease = () => {
    window.clearTimeout(graceTimer);
    graceTimer = window.setTimeout(done, RELEASE_GRACE_MS);
  };

  window.addEventListener('click', onClick, true);
  window.addEventListener('pointerup', onRelease, true);
  window.addEventListener('pointercancel', onRelease, true);
  armedTimer = window.setTimeout(done, ARMED_MAX_MS);

  disarm = done;
}
