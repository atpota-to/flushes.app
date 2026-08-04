/**
 * Five proposed OG card layouts, rendered the way the real routes render:
 * satori through `ImageResponse`, twemoji, 1200x630 PNG. Nothing here ships —
 * these are proposals to look at beside `out/` before any of it is written into
 * `src/`.
 *
 * Three things every direction below fixes, because they are the three the
 * current card gets wrong rather than five separate opinions:
 *
 *   1. The well. In the feed it is a 44px disc holding a 22px glyph — the glyph
 *      takes HALF the disc. The shipped card runs a 220px glyph in a 300px well
 *      (73%) that is a quarter of the card's width, so it reads as a balloon
 *      with a picture stretched over it. Every mockup holds the app's ratio and
 *      sizes the well against the text beside it, not against the canvas.
 *   2. The weight. The app is set at 700/800 and the card at 400, because
 *      satori will not synthesise a bold and decoy cannot be handed to it. These
 *      bundle a real font binary with a real bold face — Nunito for text, Baloo 2
 *      for figures, both rounded, both open-licence. Neither IS decoy: they
 *      stand in for it, and picking the final face is a decision to make with
 *      the wordmark in front of you.
 *   3. The roll. It is half the logo and appears on no card except the generic
 *      fallback. `StreakBadge` sets the precedent these follow: the roll is the
 *      app's mascot and appears as the glyph itself, never inside a well —
 *      "at that size beside a hero figure the disc would read as a feed row
 *      glued to a hero card".
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement as h, type CSSProperties, type ReactElement } from 'react';
import { ImageResponse } from 'next/og';
import { it } from 'vitest';
import { toneFor } from '@/lib/emoji-tone';

const OUT = join(__dirname, 'out');
const FONTS = join(__dirname, 'fonts');
const PUBLIC = join(__dirname, '..', 'public');

/* -------------------------------------------------------------------------- */
/* Tokens — copied from globals.css, as og-data.ts copies them, and for the    */
/* same reason: satori resolves no custom properties.                          */
/* -------------------------------------------------------------------------- */

const T = {
  ground: '#dceefb',
  panel: '#ffffff',
  panel2: '#f6fbff',
  ink: '#1b4f7a',
  ink2: '#2f5f7d',
  ink3: '#4b6e82',
  sky: '#5badf0',
  skyShadow: '#3b8ccb',
  onSky: '#0e3555',
  skyText: '#1f6fa8',
  chip: '#dceefb',
  shadow: 'rgba(27, 79, 122, 0.15)',
  bevel: 'rgba(255, 255, 255, 0.9)',
};

const TONES = ['#5badf0', '#ff9877', '#7fc4f5', '#ffb99f', '#3e90d2', '#e5714e'];

/** --wall, verbatim from og-data.ts. */
const WALL =
  'url("data:image/svg+xml,%3Csvg%20xmlns%3D\'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg\'%20width%3D\'80\'%20height%3D\'80\'%3E%3Cdefs%3E%3ClinearGradient%20id%3D\'f\'%20x1%3D\'0\'%20y1%3D\'0\'%20x2%3D\'0\'%20y2%3D\'1\'%3E%3Cstop%20offset%3D\'0\'%20stop-color%3D\'%23e4f2fc\'%2F%3E%3Cstop%20offset%3D\'0.62\'%20stop-color%3D\'%23dfeffb\'%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Crect%20width%3D\'80\'%20height%3D\'80\'%20fill%3D\'%23d6e9f7\'%2F%3E%3Crect%20x%3D\'14\'%20y%3D\'14\'%20width%3D\'52\'%20height%3D\'52\'%20rx%3D\'9\'%20fill%3D\'url(%23f)\'%20transform%3D\'rotate(45%2040%2040)\'%2F%3E%3Crect%20x%3D\'-26\'%20y%3D\'-26\'%20width%3D\'52\'%20height%3D\'52\'%20rx%3D\'9\'%20fill%3D\'%23ddeefb\'%20transform%3D\'rotate(45%200%200)\'%2F%3E%3Crect%20x%3D\'54\'%20y%3D\'-26\'%20width%3D\'52\'%20height%3D\'52\'%20rx%3D\'9\'%20fill%3D\'%23ddeefb\'%20transform%3D\'rotate(45%2080%200)\'%2F%3E%3Crect%20x%3D\'-26\'%20y%3D\'54\'%20width%3D\'52\'%20height%3D\'52\'%20rx%3D\'9\'%20fill%3D\'%23ddeefb\'%20transform%3D\'rotate(45%200%2080)\'%2F%3E%3Crect%20x%3D\'54\'%20y%3D\'54\'%20width%3D\'52\'%20height%3D\'52\'%20rx%3D\'9\'%20fill%3D\'%23ddeefb\'%20transform%3D\'rotate(45%2080%2080)\'%2F%3E%3C%2Fsvg%3E")';

/** --cap-well and --cap, verbatim. */
const CAP_WELL =
  'linear-gradient(180deg, rgba(255, 255, 255, 0.48) 0%, rgba(255, 255, 255, 0.24) 45%, rgba(255, 255, 255, 0) 46%), radial-gradient(130% 100% at 30% 20%, rgba(255, 255, 255, 0.7), rgba(255, 255, 255, 0) 58%)';
const CAP =
  'linear-gradient(180deg, rgba(255, 255, 255, 0.48) 0%, rgba(255, 255, 255, 0.24) 45%, rgba(255, 255, 255, 0) 46%), linear-gradient(180deg, rgba(255, 255, 255, 0.15), rgba(255, 255, 255, 0) 52%)';
/** --sheen, for flat white panels. */
const SHEEN =
  'linear-gradient(180deg, rgba(255, 255, 255, 0.26) 0%, rgba(255, 255, 255, 0.14) 45%, rgba(255, 255, 255, 0) 46%), linear-gradient(180deg, rgba(255, 255, 255, 0.15), rgba(255, 255, 255, 0) 52%)';

/** --sh-2 and --sh-3 at card scale, doubled the way og-data doubles geometry. */
const SH_2 = `0 8px 0 ${T.shadow}, inset 0 2px 0 ${T.bevel}`;
const SH_3 = `0 12px 0 ${T.shadow}, inset 0 2px 0 ${T.bevel}`;

/* -------------------------------------------------------------------------- */
/* Fonts and brand marks                                                      */
/* -------------------------------------------------------------------------- */

const FONT_SOURCES = [
  ['Nunito-700.ttf', 'https://fonts.gstatic.com/s/nunito/v32/XRXI3I6Li01BKofiOc5wtlZ2di8HDFwmRTM.ttf'],
  ['Nunito-800.ttf', 'https://fonts.gstatic.com/s/nunito/v32/XRXI3I6Li01BKofiOc5wtlZ2di8HDDsmRTM.ttf'],
  ['Baloo2-800.ttf', 'https://fonts.gstatic.com/s/baloo2/v23/wXK0E3kTposypRydzVT08TS3JnAmtdiayqpv.ttf'],
] as const;

async function loadFonts() {
  mkdirSync(FONTS, { recursive: true });
  const files: Record<string, Buffer> = {};

  for (const [name, url] of FONT_SOURCES) {
    const path = join(FONTS, name);
    if (!existsSync(path)) {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${name}: ${response.status}`);
      writeFileSync(path, Buffer.from(await response.arrayBuffer()));
    }
    files[name] = readFileSync(path);
  }

  return [
    { name: 'Nunito', data: files['Nunito-700.ttf'], weight: 700 as const, style: 'normal' as const },
    { name: 'Nunito', data: files['Nunito-800.ttf'], weight: 800 as const, style: 'normal' as const },
    { name: 'Baloo', data: files['Baloo2-800.ttf'], weight: 800 as const, style: 'normal' as const },
  ];
}

function mark(file: string, width: number, height: number, h_: number): ReactElement {
  const data = readFileSync(join(PUBLIC, file)).toString('base64');
  return h('img', {
    src: `data:image/png;base64,${data}`,
    width: Math.round((width / height) * h_),
    height: h_,
    style: { flexShrink: 0 },
  });
}

const wordmark = (height: number) => mark('flushes-wordmark.png', 1977, 408, height);
const rollMark = (height: number) => mark('flushes-roll.png', 575, 640, height);

/* -------------------------------------------------------------------------- */
/* Shared pieces                                                              */
/* -------------------------------------------------------------------------- */

/**
 * The emoji well, at the app's proportions: the glyph takes 52% of the disc,
 * near the feed's 22-in-44, so the picture sits in porcelain instead of
 * straining against it.
 */
function well(emoji: string, tone: number, size: number, extra: CSSProperties = {}) {
  return h(
    'div',
    {
      style: {
        display: 'flex',
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        borderRadius: 999,
        backgroundColor: TONES[tone % TONES.length],
        backgroundImage: CAP_WELL,
        boxShadow: `0 ${Math.round(size / 20)}px 0 ${T.shadow}, inset 0 2px 0 ${T.bevel}`,
        fontSize: Math.round(size * 0.52),
        lineHeight: 1,
        ...extra,
      },
    },
    emoji,
  );
}

function pill(children: unknown, style: CSSProperties = {}) {
  return h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        flexShrink: 0,
        borderRadius: 999,
        backgroundColor: T.chip,
        backgroundImage: CAP,
        color: T.ink,
        fontFamily: 'Nunito',
        fontWeight: 800,
        ...style,
      },
    },
    children as never,
  );
}

/** Wordmark and roll together, in the order the navigation bar sets them. */
function lockup(height: number, gap = 16) {
  return h(
    'div',
    { style: { display: 'flex', alignItems: 'center', gap, flexShrink: 0 } },
    wordmark(height),
    rollMark(Math.round(height * 1.28)),
  );
}

const page = (extra: CSSProperties = {}): CSSProperties => ({
  width: '100%',
  height: '100%',
  display: 'flex',
  flexDirection: 'column',
  backgroundColor: T.ground,
  backgroundImage: WALL,
  backgroundSize: '80px 80px',
  backgroundRepeat: 'repeat',
  fontFamily: 'Nunito',
  fontWeight: 700,
  padding: '36px 36px 48px',
  ...extra,
});

/* -------------------------------------------------------------------------- */
/* The content every mockup is drawn with                                     */
/* -------------------------------------------------------------------------- */

const FLUSH = {
  handle: '@alice.bsky.social',
  text: 'doomscrolling in here again, send a search party',
  emoji: '📱',
  date: 'July 29, 2026',
  tone: toneFor('at://did:plc:7iza6de2dwap2sbkpav7c6c6/im.flushing.right.now/3lbtkxhrmss24'),
};

const PROFILE = {
  handle: '@dame.is',
  total: '1,284',
  streak: '37-day streak',
  emoji: '🚽',
  tone: toneFor('dame.is'),
};

/* -------------------------------------------------------------------------- */
/* 1 — Row, at the app's scale                                                */
/*                                                                            */
/* The current card with its proportions corrected: the text is the hero, the */
/* well is sized to the block beside it, the brand moves to a header so the   */
/* roll has somewhere to sit, and the date becomes a chip like every other    */
/* status in the app.                                                         */
/* -------------------------------------------------------------------------- */

function rowCard(): ReactElement {
  return h(
    'div',
    { style: page() },
    h(
      'div',
      {
        style: {
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: T.panel,
          backgroundImage: SHEEN,
          borderRadius: 56,
          padding: '40px 48px 48px',
          boxShadow: SH_3,
          overflow: 'hidden',
        },
      },
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
        lockup(46),
        pill(FLUSH.date, { padding: '14px 28px', fontSize: 34, color: T.ink3, backgroundColor: T.panel2 }),
      ),
      h(
        'div',
        { style: { display: 'flex', flex: 1, alignItems: 'flex-start', gap: 36, paddingTop: 22 } },
        well(FLUSH.emoji, FLUSH.tone, 148),
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 } },
          h(
            'div',
            { style: { display: 'flex', fontSize: 46, fontWeight: 800, color: T.skyText } },
            FLUSH.handle,
          ),
          h(
            'div',
            {
              style: {
                display: 'block',
                lineClamp: 3,
                wordBreak: 'break-word',
                fontSize: 72,
                fontWeight: 800,
                lineHeight: 1.16,
                color: T.ink,
                marginTop: 8,
              },
            },
            FLUSH.text,
          ),
        ),
      ),
    ),
  );
}

function rowProfile(): ReactElement {
  return h(
    'div',
    { style: page() },
    h(
      'div',
      {
        style: {
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: T.panel,
          backgroundImage: SHEEN,
          borderRadius: 56,
          padding: '40px 48px 48px',
          boxShadow: SH_3,
          overflow: 'hidden',
        },
      },
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
        lockup(46),
      ),
      h(
        'div',
        { style: { display: 'flex', flex: 1, alignItems: 'flex-start', gap: 36, paddingTop: 18 } },
        well(PROFILE.emoji, PROFILE.tone, 148),
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 } },
          h(
            'div',
            { style: { display: 'flex', fontSize: 46, fontWeight: 800, color: T.skyText } },
            PROFILE.handle,
          ),
          h(
            'div',
            { style: { display: 'flex', alignItems: 'flex-end', marginTop: 4 } },
            h(
              'div',
              { style: { fontFamily: 'Baloo', fontWeight: 800, fontSize: 148, lineHeight: 1, color: T.ink } },
              PROFILE.total,
            ),
            h(
              'div',
              { style: { display: 'flex', fontSize: 52, fontWeight: 800, color: T.ink3, marginLeft: 18, marginBottom: 32 } },
              'flushes',
            ),
          ),
          pill(PROFILE.streak, { padding: '14px 30px', fontSize: 34, marginTop: 10, alignSelf: 'flex-start' }),
        ),
      ),
    ),
  );
}

/* -------------------------------------------------------------------------- */
/* 2 — The app, in miniature                                                  */
/*                                                                            */
/* The unfurl is a picture of the site: the floating nav pill with the whole  */
/* lockup in it, the section heading, and one feed row underneath. A reader   */
/* who clicks arrives somewhere they have already seen.                       */
/* -------------------------------------------------------------------------- */

function navPill(): ReactElement {
  return h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: T.panel,
        backgroundImage: SHEEN,
        borderRadius: 44,
        padding: '18px 28px',
        boxShadow: SH_2,
        flexShrink: 0,
      },
    },
    lockup(44),
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 12 } },
      pill('Feed', {
        padding: '12px 30px',
        fontSize: 30,
        backgroundColor: T.sky,
        color: T.onSky,
        boxShadow: `0 4px 0 ${T.skyShadow}, inset 0 2px 0 ${T.bevel}`,
      }),
      pill('Stats', { padding: '12px 30px', fontSize: 30, backgroundColor: T.panel2, color: T.ink2 }),
      pill('About', { padding: '12px 30px', fontSize: 30, backgroundColor: T.panel2, color: T.ink2 }),
    ),
  );
}

function appCard(): ReactElement {
  return h(
    'div',
    { style: page({ padding: '28px 28px 36px' }) },
    navPill(),
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 16, margin: '30px 6px 18px' } },
      h('div', { style: { display: 'flex', fontSize: 38, fontWeight: 800, color: T.ink } }, 'Recent Flushes'),
      pill(
        [
          h('div', {
            key: 'dot',
            style: { display: 'flex', width: 16, height: 16, borderRadius: 999, backgroundColor: T.sky },
          }),
          h('div', { key: 'label', style: { display: 'flex' } }, 'Live'),
        ],
        { padding: '8px 22px', fontSize: 24, color: T.skyText, gap: 10 },
      ),
    ),
    h(
      'div',
      {
        style: {
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          gap: 30,
          backgroundColor: T.panel,
          backgroundImage: SHEEN,
          borderRadius: 44,
          padding: '32px 40px',
          boxShadow: SH_3,
          overflow: 'hidden',
        },
      },
      well(FLUSH.emoji, FLUSH.tone, 128),
      h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 } },
        h('div', { style: { display: 'flex', fontSize: 42, fontWeight: 800, color: T.skyText } }, FLUSH.handle),
        h(
          'div',
          {
            style: {
              display: 'block',
              lineClamp: 2,
              wordBreak: 'break-word',
              fontSize: 62,
              fontWeight: 800,
              lineHeight: 1.16,
              color: T.ink,
              marginTop: 6,
            },
          },
          FLUSH.text,
        ),
      ),
      h('div', { style: { display: 'flex', fontSize: 34, fontWeight: 700, color: T.ink3, flexShrink: 0 } }, '6d ago'),
    ),
  );
}

function appProfile(): ReactElement {
  return h(
    'div',
    { style: page({ padding: '28px 28px 36px' }) },
    navPill(),
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 16, margin: '30px 6px 18px' } },
      well(PROFILE.emoji, PROFILE.tone, 72),
      h('div', { style: { display: 'flex', fontSize: 38, fontWeight: 800, color: T.skyText } }, PROFILE.handle),
    ),
    h(
      'div',
      {
        style: {
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          gap: 40,
          backgroundColor: T.panel,
          backgroundImage: SHEEN,
          borderRadius: 44,
          padding: '28px 40px',
          boxShadow: SH_3,
        },
      },
      // The roll as the mascot beside the figure, exactly as StreakBadge does it.
      rollMark(118),
      h(
        'div',
        { style: { display: 'flex', flexDirection: 'column' } },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'flex-end' } },
          h(
            'div',
            { style: { fontFamily: 'Baloo', fontWeight: 800, fontSize: 132, lineHeight: 1, color: T.ink } },
            PROFILE.total,
          ),
          h(
            'div',
            { style: { display: 'flex', fontSize: 48, fontWeight: 800, color: T.ink3, marginLeft: 16, marginBottom: 30 } },
            'flushes',
          ),
        ),
        pill(PROFILE.streak, { padding: '12px 26px', fontSize: 32, marginTop: 14, alignSelf: 'flex-start' }),
      ),
    ),
  );
}

/* -------------------------------------------------------------------------- */
/* 3 — Sticker                                                                */
/*                                                                            */
/* The tone colour stops being a 300px disc and becomes a third of the card,  */
/* which is the one change that makes a card survive being 300px wide: colour */
/* reads at any size, 48px type does not. The roll sits on the colour.        */
/* -------------------------------------------------------------------------- */

function stickerCard(): ReactElement {
  return h(
    'div',
    { style: page({ padding: 28 }) },
    h(
      'div',
      {
        style: {
          flex: 1,
          display: 'flex',
          borderRadius: 56,
          boxShadow: SH_3,
          overflow: 'hidden',
          backgroundColor: T.panel,
        },
      },
      h(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            width: 372,
            flexShrink: 0,
            backgroundColor: TONES[FLUSH.tone % TONES.length],
            backgroundImage: SHEEN,
            padding: 32,
          },
        },
        h('div', { style: { display: 'flex', fontSize: 150, lineHeight: 1 } }, FLUSH.emoji),
        rollMark(84),
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            flex: 1,
            minWidth: 0,
            backgroundImage: SHEEN,
            padding: '44px 48px',
          },
        },
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column' } },
          h('div', { style: { display: 'flex', fontSize: 42, fontWeight: 800, color: T.skyText } }, FLUSH.handle),
          h(
            'div',
            {
              style: {
                display: 'block',
                lineClamp: 3,
                wordBreak: 'break-word',
                fontSize: 68,
                fontWeight: 800,
                lineHeight: 1.16,
                color: T.ink,
                marginTop: 10,
              },
            },
            FLUSH.text,
          ),
        ),
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
          wordmark(46),
          h('div', { style: { display: 'flex', fontSize: 32, fontWeight: 700, color: T.ink3 } }, FLUSH.date),
        ),
      ),
    ),
  );
}

function stickerProfile(): ReactElement {
  return h(
    'div',
    { style: page({ padding: 28 }) },
    h(
      'div',
      {
        style: {
          flex: 1,
          display: 'flex',
          borderRadius: 56,
          boxShadow: SH_3,
          overflow: 'hidden',
          backgroundColor: T.panel,
        },
      },
      h(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            width: 372,
            flexShrink: 0,
            backgroundColor: TONES[PROFILE.tone % TONES.length],
            backgroundImage: SHEEN,
            padding: 32,
          },
        },
        h('div', { style: { display: 'flex', fontSize: 150, lineHeight: 1 } }, PROFILE.emoji),
        rollMark(84),
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            flex: 1,
            minWidth: 0,
            backgroundImage: SHEEN,
            padding: '44px 48px',
          },
        },
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column' } },
          h('div', { style: { display: 'flex', fontSize: 42, fontWeight: 800, color: T.skyText } }, PROFILE.handle),
          h(
            'div',
            { style: { display: 'flex', alignItems: 'flex-end', marginTop: 2 } },
            h(
              'div',
              { style: { fontFamily: 'Baloo', fontWeight: 800, fontSize: 140, lineHeight: 1, color: T.ink } },
              PROFILE.total,
            ),
            h(
              'div',
              { style: { display: 'flex', fontSize: 48, fontWeight: 800, color: T.ink3, marginLeft: 16, marginBottom: 32 } },
              'flushes',
            ),
          ),
          pill(PROFILE.streak, { padding: '12px 28px', fontSize: 32, marginTop: 12, alignSelf: 'flex-start' }),
        ),
        wordmark(46),
      ),
    ),
  );
}

/* -------------------------------------------------------------------------- */
/* 4 — Speech bubble                                                          */
/*                                                                            */
/* Rule 7 says faces are allowed and the door is open. A flush is somebody    */
/* saying something, so the text gets a bubble and the well becomes the       */
/* speaker under it, at the size a speaker should be.                         */
/* -------------------------------------------------------------------------- */

function bubbleTail(): ReactElement {
  return h('div', {
    style: {
      display: 'flex',
      width: 56,
      height: 56,
      marginTop: -28,
      marginLeft: 96,
      borderRadius: 12,
      backgroundColor: T.panel,
      transform: 'rotate(45deg)',
      boxShadow: `0 8px 0 ${T.shadow}`,
    },
  });
}

function bubbleCard(): ReactElement {
  return h(
    'div',
    { style: page({ padding: '40px 44px 44px' }) },
    h(
      'div',
      {
        style: {
          display: 'flex',
          flex: 1,
          alignItems: 'center',
          backgroundColor: T.panel,
          backgroundImage: SHEEN,
          borderRadius: 60,
          padding: '44px 56px',
          boxShadow: SH_3,
        },
      },
      h(
        'div',
        {
          style: {
            display: 'block',
            lineClamp: 3,
            wordBreak: 'break-word',
            fontSize: 82,
            fontWeight: 800,
            lineHeight: 1.14,
            color: T.ink,
          },
        },
        FLUSH.text,
      ),
    ),
    bubbleTail(),
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 22, marginTop: 12 } },
      well(FLUSH.emoji, FLUSH.tone, 104),
      h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 } },
        h('div', { style: { display: 'flex', fontSize: 42, fontWeight: 800, color: T.ink } }, FLUSH.handle),
        h('div', { style: { display: 'flex', fontSize: 30, fontWeight: 700, color: T.ink3 } }, FLUSH.date),
      ),
      lockup(44),
    ),
  );
}

function bubbleProfile(): ReactElement {
  return h(
    'div',
    { style: page({ padding: '40px 44px 44px' }) },
    h(
      'div',
      {
        style: {
          display: 'flex',
          flex: 1,
          flexDirection: 'column',
          justifyContent: 'center',
          backgroundColor: T.panel,
          backgroundImage: SHEEN,
          borderRadius: 60,
          padding: '36px 56px',
          boxShadow: SH_3,
        },
      },
      h(
        'div',
        { style: { display: 'flex', alignItems: 'flex-end' } },
        h(
          'div',
          { style: { fontFamily: 'Baloo', fontWeight: 800, fontSize: 156, lineHeight: 1, color: T.ink } },
          PROFILE.total,
        ),
        h(
          'div',
          { style: { display: 'flex', fontSize: 56, fontWeight: 800, color: T.ink3, marginLeft: 18, marginBottom: 34 } },
          'flushes',
        ),
      ),
      pill(PROFILE.streak, { padding: '14px 32px', fontSize: 36, marginTop: 16, alignSelf: 'flex-start' }),
    ),
    bubbleTail(),
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 22, marginTop: 12 } },
      well(PROFILE.emoji, PROFILE.tone, 104),
      h(
        'div',
        { style: { display: 'flex', flex: 1, minWidth: 0, fontSize: 42, fontWeight: 800, color: T.ink } },
        PROFILE.handle,
      ),
      lockup(44),
    ),
  );
}

/* -------------------------------------------------------------------------- */
/* 5 — Poster                                                                 */
/*                                                                            */
/* No inner panel at all: the wall IS the card, and the type does the work,   */
/* because type and colour are the only two things that survive a 4x          */
/* reduction. The lockup rides in a pill, which is how the app carries it.    */
/* -------------------------------------------------------------------------- */

function posterCard(): ReactElement {
  return h(
    'div',
    { style: page({ padding: '44px 52px 48px', justifyContent: 'space-between' }) },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
      pill(lockup(40, 14), { padding: '14px 28px', backgroundColor: T.panel, boxShadow: SH_2 }),
      pill(FLUSH.date, { padding: '14px 28px', fontSize: 30, color: T.ink3, backgroundColor: T.panel, boxShadow: SH_2 }),
    ),
    h(
      'div',
      { style: { display: 'flex', flexDirection: 'column' } },
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 26, marginBottom: 22 } },
        well(FLUSH.emoji, FLUSH.tone, 96),
        h('div', { style: { display: 'flex', fontSize: 46, fontWeight: 800, color: T.skyText } }, FLUSH.handle),
      ),
      h(
      'div',
      {
        style: {
          display: 'block',
          lineClamp: 3,
          wordBreak: 'break-word',
          fontSize: 92,
          fontWeight: 800,
          lineHeight: 1.1,
          letterSpacing: '-0.02em',
          color: T.ink,
        },
      },
      FLUSH.text,
      ),
    ),
  );
}

function posterProfile(): ReactElement {
  return h(
    'div',
    { style: page({ padding: '44px 52px 48px', justifyContent: 'space-between' }) },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
      pill(lockup(40, 14), { padding: '14px 28px', backgroundColor: T.panel, boxShadow: SH_2 }),
      pill(PROFILE.streak, { padding: '14px 30px', fontSize: 30, backgroundColor: T.panel, boxShadow: SH_2 }),
    ),
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 26, marginTop: 20 } },
      well(PROFILE.emoji, PROFILE.tone, 96),
      h('div', { style: { display: 'flex', fontSize: 46, fontWeight: 800, color: T.skyText } }, PROFILE.handle),
    ),
    h(
      'div',
      { style: { display: 'flex', alignItems: 'flex-end', marginTop: 10 } },
      h(
        'div',
        {
          style: {
            fontFamily: 'Baloo',
            fontWeight: 800,
            fontSize: 210,
            lineHeight: 1,
            letterSpacing: '-0.03em',
            color: T.ink,
          },
        },
        PROFILE.total,
      ),
      h(
        'div',
        { style: { display: 'flex', fontSize: 64, fontWeight: 800, color: T.ink3, marginLeft: 22, marginBottom: 46 } },
        'flushes',
      ),
    ),
  );
}

/* -------------------------------------------------------------------------- */

const MOCKUPS: Array<[string, () => ReactElement]> = [
  ['mock-1-row-flush.png', rowCard],
  ['mock-1-row-profile.png', rowProfile],
  ['mock-2-app-flush.png', appCard],
  ['mock-2-app-profile.png', appProfile],
  ['mock-3-sticker-flush.png', stickerCard],
  ['mock-3-sticker-profile.png', stickerProfile],
  ['mock-4-bubble-flush.png', bubbleCard],
  ['mock-4-bubble-profile.png', bubbleProfile],
  ['mock-5-poster-flush.png', posterCard],
  ['mock-5-poster-profile.png', posterProfile],
];

it('renders the layout mockups', async () => {
  mkdirSync(OUT, { recursive: true });
  const fonts = await loadFonts();

  for (const [file, build] of MOCKUPS) {
    const response = new ImageResponse(build(), {
      width: 1200,
      height: 630,
      emoji: 'twemoji',
      fonts,
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    writeFileSync(join(OUT, file), bytes);
    // eslint-disable-next-line no-console
    console.log(`${file}  ${bytes.length} bytes`);
  }
}, 240_000);
