/**
 * The sound of it.
 *
 * Every effect here is synthesised at play time — there is no audio asset in
 * this repo and none is fetched. A flush is filtered noise on a falling
 * band-pass; a drop is a sine whose pitch rises as it decays. That is about
 * eighty lines, against a few hundred kilobytes for samples that would have to
 * be downloaded before the first one could play, on a connection the visitor
 * is already spending on the feed.
 *
 * Deliberately in a module with NO 'use client' directive, for the same reason
 * lib/theme.ts is — layout.tsx is a Server Component and inlines the storage
 * key into the blocking script that reads the preference before first paint.
 * A plain value imported across a 'use client' boundary arrives as a reference
 * proxy rather than the string; see the note in lib/theme.ts for what that
 * looked like when it went wrong for the theme.
 *
 * Off is the default and it is not a close call. Sound that arrives unasked on
 * a page somebody opened in a background tab is the single most hostile thing
 * a website can do, and this app is frequently opened somewhere quiet.
 */

export type SoundPref = 'on' | 'off';

export const SOUND_STORAGE_KEY = 'sound';

/** Off. See the note above; this is not a knob to turn. */
export const DEFAULT_SOUND: SoundPref = 'off';

export type SoundName =
  /** The refresh, and a full-charge publish. The long one. */
  | 'flush'
  /** A single drop of water. Arrivals, commits, small confirmations. */
  | 'drop'
  /** The handle being pushed. Press states. */
  | 'clunk'
  /** A bubble reaching the top. */
  | 'pop'
  /** A row being dragged past its threshold. */
  | 'swipe'
  /** A milestone landing. */
  | 'sparkle'
  /** One notch of the emoji dial. Mechanical, not watery. */
  | 'detent'
  /** Every button in the app, unless it asks for one of the two below. */
  | 'tap'
  /** The nav roll, and anything else that opens something bigger than itself. */
  | 'tapBright'
  /** Closing, dismissing, going back. The same bubble, lower and quieter. */
  | 'tapSoft';

/**
 * One context for the tab, created on demand.
 *
 * Not created at module scope: constructing an AudioContext before a user
 * gesture leaves it 'suspended' in every browser with an autoplay policy, and
 * Chrome logs a warning for it on every page load. The first call to play()
 * happens inside a click by construction — the only way sound is on is that
 * somebody switched it on.
 */
let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return null;
    try {
      ctx = new Ctor();
    } catch {
      return null;
    }
  }
  // Safari suspends the context when a tab is backgrounded and does not resume
  // it on its own.
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function rand(a: number, b: number): number {
  return a + Math.random() * (b - a);
}

/** White noise, generated once per call. Cheap at these durations. */
function noise(c: AudioContext, seconds: number): AudioBuffer {
  const len = Math.max(1, Math.floor(c.sampleRate * seconds));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
  return buf;
}

/**
 * A drop: a short sine that rises in pitch as it dies.
 *
 * Rising, not falling — a falling blip reads as a UI error tone. The pitch
 * going up while the amplitude goes down is what the ear hears as a small
 * volume of water closing over itself.
 */
function drop(c: AudioContext, t: number, level = 1): void {
  const o = c.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(rand(420, 640), t);
  o.frequency.exponentialRampToValueAtTime(rand(1100, 1900), t + 0.055);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.09 * level, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + 0.14);
}

/**
 * The bubble every button in the app answers with.
 *
 * One shape, three brightnesses. A bubble is a sine whose pitch rises steeply
 * as it dies — the same trick as `drop` above and for the same reason, because
 * a falling pitch is what the ear reads as a UI error tone. What makes this one
 * a bubble rather than a drop is the second, quieter partial an octave and a
 * half up: it puts a hard edge on the attack, which is the "bl" of a bloop.
 *
 * `bright` is the whole knob, 0..1, and it moves the base frequency between
 * 250Hz and 680Hz. Nothing else changes between the three — a family that
 * varied its envelope as well would stop sounding like one sound at three
 * pitches, and the point is that the app has one voice for "you pressed a
 * thing".
 *
 * The range started an octave higher (380-1250Hz) and was too shrill in use:
 * a real bubble surfacing is a low, round resonance, and at 1145Hz the nav
 * roll was reading as a notification chime rather than as water. Three things
 * came down together, because lowering the fundamental alone would have left
 * the harmonic sticking out on top of it — the sweep is shallower, the upper
 * partial is nearer the fundamental and quieter, and the tail is a shade
 * longer, which is what makes a low blip sound round rather than clipped.
 *
 * Every call detunes itself by up to ±6%. Twenty identical taps in a row is
 * what makes an interface sound mechanical, and the variance is small enough
 * that no single tap sounds wrong.
 */
function bubble(c: AudioContext, t: number, bright: number, level = 1): void {
  const base = (250 + bright * 430) * (0.94 + Math.random() * 0.12);

  const o = c.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(base, t);
  o.frequency.exponentialRampToValueAtTime(base * 2.0, t + 0.055);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.075 * level, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.135);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + 0.15);

  // The edge on the attack. Short enough to be a transient rather than a note.
  const h = c.createOscillator();
  h.type = 'sine';
  h.frequency.setValueAtTime(base * 2.4, t);
  h.frequency.exponentialRampToValueAtTime(base * 3.3, t + 0.03);
  const hg = c.createGain();
  hg.gain.setValueAtTime(0.0001, t);
  hg.gain.exponentialRampToValueAtTime(0.012 * level, t + 0.004);
  hg.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
  h.connect(hg).connect(c.destination);
  h.start(t);
  h.stop(t + 0.06);
}

const VOICES: Record<SoundName, (c: AudioContext, t: number) => void> = {
  /**
   * Noise through a band-pass sweeping 2.2kHz down to 240Hz over a second and
   * a half, with a handful of drops scattered through the tail. The sweep is
   * the whole trick: it is what turns a hiss into water going somewhere.
   */
  flush(c, t) {
    const dur = 1.6;
    const src = c.createBufferSource();
    src.buffer = noise(c, dur);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.1;
    bp.frequency.setValueAtTime(2200, t);
    bp.frequency.exponentialRampToValueAtTime(240, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.14, t + 0.14);
    g.gain.setValueAtTime(0.14, t + dur * 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bp).connect(g).connect(c.destination);
    src.start(t);
    src.stop(t + dur);
    for (let i = 0; i < 5; i += 1) drop(c, t + 0.5 + i * rand(0.12, 0.24), 0.5);
  },

  drop(c, t) {
    drop(c, t);
  },

  /** Porcelain and metal: a triangle dropping an octave and a half, fast. */
  clunk(c, t) {
    const o = c.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(180, t);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.1);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + 0.18);
  },

  /** A bubble giving up: high, falling, and over in 80ms. */
  pop(c, t) {
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(rand(900, 1500), t);
    o.frequency.exponentialRampToValueAtTime(rand(200, 380), t + 0.06);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.06, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + 0.1);
  },

  /** A short wet sweep, for a row passing its threshold under the thumb. */
  swipe(c, t) {
    const dur = 0.22;
    const src = c.createBufferSource();
    src.buffer = noise(c, dur);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.6;
    bp.frequency.setValueAtTime(600, t);
    bp.frequency.exponentialRampToValueAtTime(2400, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.07, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bp).connect(g).connect(c.destination);
    src.start(t);
    src.stop(t + dur);
  },

  /**
   * The emoji dial passing a notch.
   *
   * The one sound in here that is not water, and deliberately: the dial is a
   * rotary phone's disc, a mechanical object among the porcelain, and a bubble
   * per notch would have made spinning it sound like blowing through a straw.
   * A noise transient through a high band-pass, over in twelve milliseconds,
   * at a third of a tap's level — this fires up to about twenty times a second
   * on a slow spin, so it has to be something the ear can hear a lot of.
   *
   * The band moves ±12% per notch. A dial should sound mechanical; identical
   * repeats sound like a sample.
   */
  detent(c, t) {
    const dur = 0.02;
    const src = c.createBufferSource();
    src.buffer = noise(c, dur);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.3;
    bp.frequency.setValueAtTime(2100 * (0.88 + Math.random() * 0.24), t);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.03, t + 0.001);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.012);
    src.connect(bp).connect(g).connect(c.destination);
    src.start(t);
    src.stop(t + dur);
  },

  /** The default for every button. Mid-bright. */
  tap(c, t) {
    bubble(c, t, 0.45);
  },

  /** Brighter and a touch louder, for a control that opens something bigger
   *  than itself — the navigation roll is the one this was written for. */
  tapBright(c, t) {
    bubble(c, t, 0.88, 1.1);
  },

  /** Lower and quieter. Closing, dismissing, going back. */
  tapSoft(c, t) {
    bubble(c, t, 0.16, 0.8);
  },

  /** Three rising sine pips. The only cheerful thing in here. */
  sparkle(c, t) {
    [880, 1320, 1760].forEach((hz, i) => {
      const at = t + i * 0.07;
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(hz, at);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.05, at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.18);
      o.connect(g).connect(c.destination);
      o.start(at);
      o.stop(at + 0.2);
    });
  },
};

/**
 * Plays one effect. Callers do not check whether sound is on — useSound()
 * hands back a play() that is a no-op when it is off, so every call site is
 * one unguarded line.
 */
export function playSound(name: SoundName): void {
  const c = audio();
  if (!c) return;
  const voice = VOICES[name];
  if (!voice) return;
  try {
    // A hair in the future: scheduling at exactly currentTime can land in a
    // block the graph has already rendered, which clips the attack.
    voice(c, c.currentTime + 0.01);
  } catch {
    // A device that refuses to play is not worth an error boundary.
  }
}

/** Releases the context when sound is switched off, so the tab stops holding
 *  an audio session open (which on iOS shows in the control centre). */
export function closeSound(): void {
  if (!ctx) return;
  void ctx.close().catch(() => {});
  ctx = null;
}
