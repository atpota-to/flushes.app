/**
 * Renders the two dynamic OG routes with stubbed data so a spread of cards can
 * be looked at side by side. Mocks only the two lookups in `@/lib/og-data`;
 * everything below that — the card composition in each route, the palette, the
 * wall, the well, the brand PNGs, `renderOgCard` — is the shipping code.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it, vi } from 'vitest';
import { toneFor } from '@/lib/emoji-tone';
import type { OgFlush, OgProfile } from '@/lib/og-data';

const OUT = join(__dirname, 'out');

const state: { flush: OgFlush | null; profile: OgProfile | null } = {
  flush: null,
  profile: null,
};

vi.mock('@/lib/og-data', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/og-data')>();
  return {
    ...actual,
    getFlushForOg: async () => state.flush,
    getProfileForOg: async () => state.profile,
  };
});

const TONE_NAMES = [
  'sky base (--em-a-2)',
  'coral base (--em-b-2)',
  'sky light (--em-a-1)',
  'coral light (--em-b-1)',
  'sky deep (--em-a-3)',
  'coral deep (--em-b-3)',
];

/** The TID alphabet, so a generated rkey is one the app could really hold. */
const TID_ALPHABET = '234567abcdefghijklmnopqrstuvwxyz';
const TID_STEM = '3lbtkxhrmss2';

/** The first rkey whose AT URI hashes to `tone`, so the fill is chosen on purpose. */
function rkeyForTone(did: string, tone: number): string {
  for (const char of TID_ALPHABET) {
    const rkey = `${TID_STEM}${char}`;
    if (toneFor(`at://${did}/im.flushing.right.now/${rkey}`) === tone) return rkey;
  }
  throw new Error(`no rkey hashes to tone ${tone} for ${did}`);
}

const DID = 'did:plc:7iza6de2dwap2sbkpav7c6c6';
const DID_2 = 'did:plc:v7iqoi7jnvpgvbqjqvdxmvpk';

/**
 * A year of plausible day counts, generated from a seed so two runs draw the
 * same graph. `density` is the chance a given day has any flushes at all, which
 * is what makes one profile read as daily and another as occasional.
 */
function daysFor(seed: number, density: number, endGap = 0): Array<{ date: string; count: number }> {
  const days: Array<{ date: string; count: number }> = [];
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };

  const today = Date.UTC(2026, 7, 4);
  for (let back = 364; back >= endGap; back -= 1) {
    const roll = next();
    if (roll > density) continue;
    const date = new Date(today - back * 86_400_000).toISOString().slice(0, 10);
    days.push({ date, count: 1 + Math.floor(next() * (roll < density / 3 ? 6 : 2)) });
  }
  return days;
}

interface Sample {
  file: string;
  route: string;
  title: string;
  note: string;
  render: () => Promise<Response>;
}

async function flushCard(flush: OgFlush): Promise<Response> {
  state.flush = flush;
  const mod = await import('@/app/flush/[handle]/[rkey]/opengraph-image');
  return mod.default({ params: { handle: flush.handle, rkey: 'sample' } });
}

async function profileCard(profile: OgProfile | null, handle: string): Promise<Response> {
  state.profile = profile;
  const mod = await import('@/app/profile/[handle]/opengraph-image');
  return mod.default({ params: { handle } });
}

async function siteCard(): Promise<Response> {
  const mod = await import('@/app/opengraph-image');
  return mod.default();
}

function flush(over: Partial<OgFlush> & { tone?: number }): OgFlush {
  const { tone, ...rest } = over;
  const handle = rest.handle ?? 'dame.is';
  const did = handle.startsWith('did:') ? handle : DID;
  return {
    uri: `at://${did}/im.flushing.right.now/${rkeyForTone(did, tone ?? 0)}`,
    text: 'be right back',
    emoji: '🚽',
    handle,
    createdAt: '2026-07-29T14:12:00.000Z',
    ...rest,
  };
}

const SAMPLES: Sample[] = [
  {
    file: 'site-01-home.png',
    route: '/ · /about · /stats · /donate · /login',
    title: 'Site · the card every other route inherits',
    note: 'The masthead: tagline, subline, and the stance chip with its flag.',
    render: () => siteCard(),
  },
  {
    file: 'flush-01-short.png',
    route: '/flush/[handle]/[rkey]',
    title: 'Flush · short text',
    note: 'The common case: a few words at the 64px step, sky-base well.',
    render: () =>
      flushCard(flush({ text: 'brb, nature calls', emoji: '🚽', tone: 0 })),
  },
  {
    file: 'flush-02-medium.png',
    route: '/flush/[handle]/[rkey]',
    title: 'Flush · medium text',
    note: 'Two lines at the 56px step, coral-base well.',
    render: () =>
      flushCard(
        flush({
          handle: 'alice.bsky.social',
          text: 'doomscrolling in here again, send a search party',
          emoji: '📱',
          tone: 1,
        }),
      ),
  },
  {
    file: 'flush-03-long.png',
    route: '/flush/[handle]/[rkey]',
    title: 'Flush · long text (truncated)',
    note: 'Past the 76-code-point budget: cut with an ellipsis at the 48px floor.',
    render: () =>
      flushCard(
        flush({
          handle: 'benjamin.longwinded.example.com',
          text: 'I have been in here for what feels like a geological era and I regret every single decision that led me to this moment, including the burrito',
          emoji: '😵',
          tone: 4,
        }),
      ),
  },
  {
    file: 'flush-04-no-text.png',
    route: '/flush/[handle]/[rkey]',
    title: 'Flush · no text',
    note: 'The lexicon allows an empty body — the well and the handle carry the card.',
    render: () => flushCard(flush({ text: '', emoji: '💩', tone: 5 })),
  },
  {
    file: 'flush-05-emoji-in-text.png',
    route: '/flush/[handle]/[rkey]',
    title: 'Flush · emoji inside the text',
    note: 'Twemoji glyphs inline, at the 64px step.',
    render: () =>
      flushCard(
        flush({ handle: 'jay.bsky.team', text: '🧻 situation critical 😳', emoji: '🧻', tone: 2 }),
      ),
  },
  {
    file: 'flush-06-long-handle.png',
    route: '/flush/[handle]/[rkey]',
    title: 'Flush · handle at the truncation limit',
    note: 'Handles are cut to 22 code points so the footer can never be pushed off.',
    render: () =>
      flushCard(
        flush({
          handle: 'reallyverylonghandle.subdomain.example.social',
          text: 'made it, barely',
          emoji: '💨',
          tone: 3,
        }),
      ),
  },
  {
    file: 'flush-07-did.png',
    route: '/flush/[handle]/[rkey]',
    title: 'Flush · DID instead of a handle',
    note: 'No verified handle: the bare DID is printed, without an @.',
    render: () =>
      flushCard(flush({ handle: DID_2, text: 'anonymous but regular', emoji: '🧼', tone: 1 })),
  },
  {
    file: 'flush-08-no-date.png',
    route: '/flush/[handle]/[rkey]',
    title: 'Flush · implausible timestamp dropped',
    note: 'A record dated year 1 AD loses the date rather than printing it.',
    render: () =>
      flushCard(
        flush({ handle: 'chris.example.org', text: 'time is a construct', emoji: '💭', tone: 4, createdAt: null }),
      ),
  },
  {
    file: 'flush-09-unbroken.png',
    route: '/flush/[handle]/[rkey]',
    title: 'Flush · one unbroken string',
    note: 'No spaces to wrap at: `word-break` plus the truncator keep it inside the card.',
    render: () =>
      flushCard(
        flush({
          handle: 'stress.test.example',
          text: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          emoji: '🪠',
          tone: 3,
        }),
      ),
  },
  {
    file: 'profile-01-typical.png',
    route: '/profile/[handle]',
    title: 'Profile · typical',
    note: 'Four-digit total at the full 140px hero, active streak chip.',
    render: () =>
      profileCard(
        { handle: 'dame.is', totalCount: 1284, currentStreak: 37, topEmoji: '🚽', days: daysFor(7, 0.82) },
        'dame.is',
      ),
  },
  {
    file: 'profile-02-big.png',
    route: '/profile/[handle]',
    title: 'Profile · seven-digit total',
    note: 'The hero steps down to 88px so the label stays on one line.',
    render: () =>
      profileCard(
        { handle: 'flushmaster.bsky.social', totalCount: 1234567, currentStreak: 402, topEmoji: '💩', days: daysFor(11, 0.99) },
        'flushmaster.bsky.social',
      ),
  },
  {
    file: 'profile-03-zero.png',
    route: '/profile/[handle]',
    title: 'Profile · no flushes yet',
    note: 'A real account with nothing indexed: zero and "No active streak".',
    render: () =>
      profileCard(
        { handle: 'newcomer.bsky.social', totalCount: 0, currentStreak: 0, topEmoji: '🚽', days: [] },
        'newcomer.bsky.social',
      ),
  },
  {
    file: 'profile-04-singular.png',
    route: '/profile/[handle]',
    title: 'Profile · exactly one',
    note: 'Singular "flush" and a one-day streak.',
    render: () =>
      profileCard(
        { handle: 'firsttimer.example.com', totalCount: 1, currentStreak: 1, topEmoji: '😌', days: [{ date: '2026-08-04', count: 1 }] },
        'firsttimer.example.com',
      ),
  },
  {
    file: 'profile-05-long-handle.png',
    route: '/profile/[handle]',
    title: 'Profile · long handle',
    note: 'Same 22-code-point cut as the flush card.',
    render: () =>
      profileCard(
        {
          handle: 'reallyverylonghandle.subdomain.example.social',
          totalCount: 318,
          currentStreak: 0,
          topEmoji: '🧻',
          // Stopped two months ago: the graph's right-hand columns go empty,
          // which is the shape "no active streak" has as a picture.
          days: daysFor(23, 0.35, 62),
        },
        'reallyverylonghandle.subdomain.example.social',
      ),
  },
  {
    file: 'profile-06-no-graph.png',
    route: '/profile/[handle]',
    title: 'Profile · no day counts',
    note: 'The RPC answered without a usable `days` array: the graph is dropped rather than drawn empty.',
    render: () =>
      profileCard(
        { handle: 'partial.example.com', totalCount: 640, currentStreak: 12, topEmoji: '💧', days: null },
        'partial.example.com',
      ),
  },
  {
    file: 'fallback-01-generic.png',
    route: 'either route, no data',
    title: 'Generic fallback',
    note: 'No such handle, a filtered flush, or the index unreachable.',
    render: () => profileCard(null, 'nobody.invalid'),
  },
];

it('renders the OG sample spread', async () => {
  mkdirSync(OUT, { recursive: true });

  const manifest: Array<Record<string, unknown>> = [];

  for (const sample of SAMPLES) {
    const startedAt = process.hrtime.bigint();
    const response = await sample.render();
    const bytes = Buffer.from(await response.arrayBuffer());
    const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
    writeFileSync(join(OUT, sample.file), bytes);

    const tone = state.flush ? toneFor(state.flush.uri) : null;
    manifest.push({
      file: sample.file,
      route: sample.route,
      title: sample.title,
      note: sample.note,
      bytes: bytes.length,
      status: response.status,
      cacheControl: response.headers.get('Cache-Control'),
      renderMs: Math.round(ms),
      tone: tone === null ? null : TONE_NAMES[tone % TONE_NAMES.length],
    });

    // eslint-disable-next-line no-console
    console.log(`${sample.file}  ${bytes.length} bytes  ${response.status}  ${ms.toFixed(0)}ms`);
    state.flush = null;
    state.profile = null;
  }

  writeFileSync(join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}, 180_000);
