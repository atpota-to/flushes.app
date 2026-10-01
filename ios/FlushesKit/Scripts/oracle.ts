/**
 * The website's own pure modules, run over a fixed set of inputs, so the Swift
 * port can be tested against what the site actually does rather than against
 * a reading of it.
 *
 * Run from the repository root, in UTC (several outputs are local-time):
 *
 *   npx rolldown ios/FlushesKit/Scripts/oracle.ts --format cjs --platform node -o /tmp/oracle.cjs
 *   TZ=UTC node /tmp/oracle.cjs > ios/FlushesKit/Tests/FlushesKitTests/Fixtures/oracle.json
 */
import { authorName, flushBody, linkableHandle, shortenDid, truncateFlushText } from '../../../src/lib/flush-text';
import { formatFlushDate, formatRelativeTime } from '../../../src/lib/time-utils';
import { flushSortTime, insertByRecency, mergeByRecency } from '../../../src/lib/flush-order';
import { insertReply, safeCount } from '../../../src/lib/flush-interactions';
import { buildThread } from '../../../src/lib/thread-order';
import { milestoneFor } from '../../../src/lib/milestones';
import { secondStickerPlacementFor, stickerPlacementFor } from '../../../src/lib/sticker-placement';
import { toneFor } from '../../../src/lib/emoji-tone';
import {
  newerPreferences,
  parsePreferences,
  preferencesEqual,
  visibleFlushEmojis,
  visibleReactionEmojis,
} from '../../../src/lib/preferences';
import { addRecentAccount, parseRecentAccounts, updateRecentHandles } from '../../../src/lib/recent-accounts';
import { computeAchievements, isCustomFlushText, toAchievementCards } from '../../../src/lib/achievements';
import { buildDayRhythm, hourLabel, spokenHour } from '../../../src/lib/day-rhythm';
import { buildActivityChart } from '../../../src/lib/activity-chart';
import { buildContributionGraph, daysInGraphWindow } from '../../../src/lib/contribution-graph';
import {
  checkpointNote,
  formatUsd,
  goalCheckpoints,
  parseFundraiserRecord,
  parseFundraiserTotal,
  progressPercent,
} from '../../../src/lib/fundraiser';
import { byNewestFirst, parseDonorRecord, isDid, isHandle } from '../../../src/lib/donors';
import { sortItems } from '../../../src/lib/feedback';
import { buildUpdate, measureUpdate, updateLines } from '../../../src/lib/flushes-update';
import { SCOPE, grantsCollection } from '../../../src/lib/oauth/scopes';
import type { FlushEntry } from '../../../src/lib/types/flush';
import type { HydratedReply } from '../../../src/lib/types/interactions';
import type { ProfileStats } from '../../../src/lib/types/stats';

const NOW = Date.parse('2026-09-15T12:00:00.000Z');

const handles = [
  'dame.is', '@dame.is', ' Alice.Bsky.Social ', 'unknown', 'did:plc:abc', 'bad..dots', 'x.invalid',
  'e5cd12ab...', '', 'a-b.c-d.example', '-bad.com', 'ok.co', 'xn--bcher-kva.example',
];
const dids = ['did:plc:q7suwaz53ztc4mbiqyygbn43', 'did:web:example.com', '', 'did:plc:short'];
const texts = [
  'is flushing', 'is taking a shit', 'IS damn tired', 'flushing', '', 'is ', 'is 🚽🚽🚽',
  'is reading a very long book about the history of plumbing in the roman empire and beyond',
  '😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨😮‍💨',
];

const text = {
  linkableHandle: handles.map((h) => [h, linkableHandle(h)]),
  shortenDid: dids.map((d) => [d, shortenDid(d)]),
  authorName: handles.flatMap((h) => dids.map((d) => [h, d, authorName(h, d)])),
  flushBody: texts.flatMap((t) => ['dame.is', 'alice.example', null].map((h) => [t, h, flushBody(t, h)])),
  truncate: texts.map((t) => [t, truncateFlushText(t)]),
  isCustom: texts.concat(['Is Flushing', 'is   flushing  ', 'is', 'hello']).map((t) => [t, isCustomFlushText(t)]),
};

const stamps = [
  '2026-09-15T11:59:30.000Z', '2026-09-15T11:59:59Z', '2026-09-15T11:30:00Z', '2026-09-15T01:00:00Z',
  '2026-09-12T12:00:00Z', '2026-09-01T12:00:00Z', '2026-08-01T12:00:00Z', '2026-09-15T12:00:30Z',
  '2026-09-15T12:05:00Z', '2027-01-01T00:00:00Z', '0001-01-01T00:00:00Z', 'not a date', '',
  '2026-09-30T23:25:23.846034+00:00', '2026-10-01T06:41:39.498+00:00', '2026-04-21',
];
const time = {
  relative: stamps.map((s) => [s, formatRelativeTime(s, NOW)]),
  absolute: stamps.map((s) => [s, formatFlushDate(s)]),
  sortTime: stamps.map((s) => [s, flushSortTime(s, NOW)]),
};

function entry(uri: string, createdAt: string, sortAt?: string): FlushEntry {
  return { id: uri, uri, cid: 'c', authorDid: 'did:plc:x', authorHandle: null, text: 't', emoji: '🚽', createdAt, ...(sortAt ? { sortAt } : {}) };
}
const sorted = [
  entry('at://a/c/1', '2026-09-15T11:00:00Z', '2026-09-15T11:00:00Z'),
  entry('at://a/c/2', '2026-09-15T09:00:00Z', '2026-09-15T09:00:00Z'),
  entry('at://a/c/3', '2026-09-14T09:00:00Z', '2026-09-14T09:00:00Z'),
];
const arrivals = [
  entry('at://a/c/new', '2026-09-15T11:59:00Z'),
  entry('at://a/c/back', '2026-09-15T10:00:00Z'),
  entry('at://a/c/old', '2019-01-01T00:00:00Z'),
  entry('at://a/c/future', '2099-01-01T00:00:00Z'),
];
const order = {
  insert: arrivals.map((e) => [e.uri, insertByRecency(sorted, e, NOW).map((x) => x.uri)]),
  merge: mergeByRecency(sorted, [arrivals[1], sorted[0], arrivals[2]], NOW).map((x) => x.uri),
};

function reply(uri: string, parentUri: string, createdAt: string, depth = 0): HydratedReply {
  return { uri, cid: 'c', authorDid: 'did:plc:x', authorHandle: null, text: 't', rootUri: 'root', parentUri, createdAt, depth };
}
const flat = [
  reply('r3', 'r1', '2026-09-15T03:00:00Z'),
  reply('r1', 'root', '2026-09-15T01:00:00Z'),
  reply('r2', 'root', '2026-09-15T02:00:00Z'),
  reply('r4', 'r3', '2026-09-15T04:00:00Z'),
  reply('orphan', 'gone', '2026-09-15T00:30:00Z'),
  reply('cycleA', 'cycleB', '2026-09-15T05:00:00Z'),
  reply('cycleB', 'cycleA', '2026-09-15T06:00:00Z'),
  reply('self', 'self', '2026-09-15T07:00:00Z'),
  reply('r5', 'r1', 'bad date'),
];
const built = buildThread(flat, 'root');
const threads = {
  built: built.map((r) => [r.uri, r.depth]),
  insertNested: insertReply(built, reply('new', 'r1', '2026-09-15T08:00:00Z', 1)).map((r) => r.uri),
  insertTop: insertReply(built, reply('new', 'root', '2026-09-15T08:00:00Z', 0)).map((r) => r.uri),
  safeCount: [3, 3.7, -1, 0, NaN, Infinity, '4', null].map((v) => [String(v), safeCount(v)]),
};

const keys = [
  'at://did:plc:q7suwaz53ztc4mbiqyygbn43/im.flushing.right.now/3mwsauo7etg2s',
  'at://did:plc:q7suwaz53ztc4mbiqyygbn43/im.flushing.right.now/3mwriikqkzw2l',
  'at://did:plc:zykyklbppjqfsr53eluqxvm6/im.flushing.right.now/3abc',
  '🚽', '💩', '😮‍💨', '🏳️‍⚧️', '', 'x',
];
const hashes = keys.map((k) => {
  const first = stickerPlacementFor(k);
  return { key: k, tone: toneFor(k), first, second: secondStickerPlacementFor(k, first), secondAlone: secondStickerPlacementFor(k, null) };
});
const milestones = [0, 1, 2, 42, 69, 100, 111, 420, 500, 1000, 2000, 1100, -1, 1.5].map((n) => [n, milestoneFor(n)]);

const prefInputs: unknown[] = [
  null,
  'nope',
  {},
  { hiddenFlushEmojis: ['🚽', '🚽', 'nope', '💩'], randomizeFlushEmoji: false, swipeLeftEmoji: '🎉', swipeRightEmoji: '💩', theme: 'dark', sound: false, updatedAt: '2026-01-01T00:00:00Z' },
  { hiddenReactionEmojis: '🚽', theme: 'blue', updatedAt: 'garbage', randomizeReactionEmoji: 'yes' },
  { hiddenFlushEmojis: ['🚽x', ' 🧻', 42], updatedAt: '' },
];
const parsedPrefs = prefInputs.map((p) => parsePreferences(p));
const allHidden = parsePreferences({ hiddenFlushEmojis: ['🚽', '🧻', '💩', '💨', '🚾', '🧼', '🪠', '🚻', '🫧'] });
const preferences = {
  parsed: parsedPrefs,
  visibleFlushCount: parsedPrefs.map((p) => visibleFlushEmojis(p).length),
  visibleReactionCount: parsedPrefs.map((p) => visibleReactionEmojis(p).length),
  allHiddenVisible: visibleFlushEmojis(allHidden),
  newer: newerPreferences(parsedPrefs[2], parsedPrefs[3]).updatedAt,
  equal: [preferencesEqual(parsedPrefs[0], parsedPrefs[2]), preferencesEqual(parsedPrefs[0], parsedPrefs[3])],
};

const accountInputs: unknown[] = [
  null,
  [
    { did: 'did:plc:a', handle: 'Alice.Example', lastUsedAt: '2026-01-01T00:00:00Z' },
    { did: 'did:plc:b', handle: 'bob.example', lastUsedAt: '2026-03-01T00:00:00Z' },
    { did: 'did:plc:a', handle: 'dupe.example', lastUsedAt: '2027-01-01T00:00:00Z' },
    { did: 'nope', handle: 'x.example' },
    { did: 'did:plc:c', handle: 'nodot' },
    { did: 'did:plc:d', handle: 'dee.example', lastUsedAt: 'garbage' },
    { did: 'did:plc:e', handle: 'e.example', lastUsedAt: '2025-01-01T00:00:00Z' },
    { did: 'did:plc:f', handle: 'f.example', lastUsedAt: '2025-06-01T00:00:00Z' },
    { did: 'did:plc:g', handle: 'g.example', lastUsedAt: '2024-06-01T00:00:00Z' },
  ],
];
const parsedAccounts = accountInputs.map((a) => parseRecentAccounts(a));
const accounts = {
  parsed: parsedAccounts,
  added: addRecentAccount(parsedAccounts[1], { did: 'did:plc:g', handle: 'G.Example' }, '2026-09-15T12:00:00.000Z'),
  addedInvalid: addRecentAccount(parsedAccounts[1], { did: 'x', handle: 'g.example' }, '2026-09-15T12:00:00.000Z'),
  updated: updateRecentHandles(parsedAccounts[1], new Map([['did:plc:b', 'Robert.Example'], ['did:plc:a', 'bad handle']])),
};

function stats(overrides: Partial<ProfileStats>): ProfileStats {
  return {
    did: 'did:plc:x', handle: null, totalCount: 0, firstFlushAt: null, lastFlushAt: null, days: [],
    currentStreak: 0, longestStreak: 0, streakActiveToday: false,
    hourHistogram: new Array(24).fill(0), weekdayHistogram: new Array(7).fill(0), emojiStats: [], buddies: [],
    ...overrides,
  };
}
const statsCases: ProfileStats[] = [
  stats({}),
  stats({
    totalCount: 1158, firstFlushAt: '2025-03-11T00:04:34Z', longestStreak: 235,
    days: [
      { date: '2025-01-01', count: 2 }, { date: '2025-03-01', count: 11 }, { date: '2025-03-02', count: 1 },
      { date: '2025-05-10', count: 3 }, { date: '2024-02-29', count: 1 }, { date: 'bad', count: 4 },
    ],
    hourHistogram: [60, 68, 71, 40, 2, 9, 7, 30, 20, 10, 10, 10, 10, 10, 10, 10, 10, 0, 1, 1, 1, 1, 1, 1],
    weekdayHistogram: [179, 174, 177, 160, 150, 140, 178],
    emojiStats: [{ emoji: '🚽', count: 297 }, { emoji: '1️⃣', count: 124 }, { emoji: '2️⃣', count: 122 }, { emoji: '🏳️‍⚧️', count: 3 }, { emoji: '💩', count: 0 }],
    buddies: [1, 2, 3, 4, 5, 6].map((i) => ({ did: `did:plc:b${i}`, handle: null, syncCount: 2, lastSyncAt: '' })),
  }),
  stats({ totalCount: 7, firstFlushAt: '2099-01-01T00:00:00Z', longestStreak: 3, days: [{ date: '2026-09-01', count: 7 }] }),
];
const achievements = statsCases.map((s, i) => {
  const list = computeAchievements(s, new Date(NOW), { custom: i * 7, counted: 100 });
  return {
    list: list.map((a) => [a.id, a.unlocked, Math.round(a.progress * 1e6) / 1e6, a.detail, a.description]),
    cards: toAchievementCards(list).map((c) => [c.id, c.face.id, c.reached, c.next?.id ?? null, c.tiers.length]),
  };
});

const dates = [
  '2026-09-15T23:30:00Z', '2026-09-15T00:10:00Z', '2026-09-14T13:00:00Z', '2026-09-01T09:00:00Z',
  '2026-08-01T09:00:00Z', '2026-07-31T09:00:00Z', '2026-01-01T09:00:00Z', '2025-03-01T09:00:00Z',
].map((s) => new Date(s));
const rhythm = buildDayRhythm(dates);
const charts = {
  rhythm,
  hourLabels: [0, 1, 11, 12, 13, 23, 24, -1].map((h) => [h, hourLabel(h), spokenHour(h)]),
  chartDay: buildActivityChart(dates.slice(0, 3), new Date(NOW)),
  chartWeek: buildActivityChart(dates.slice(0, 5), new Date(NOW)),
  chartMonth: buildActivityChart(dates, new Date(NOW)),
  chartEmpty: buildActivityChart([], new Date(NOW)),
};
const graph = buildContributionGraph(
  [{ date: '2026-09-15', count: 2 }, { date: '2026-09-14', count: 7 }, { date: '2026-01-01', count: 4 }, { date: '2026-01-01', count: 1 }, { date: '2025-09-16', count: 1 }, { date: '2025-09-15', count: 9 }],
  new Date(NOW),
);
const contribution = {
  weeks: graph.weeks.map((w) => w.cells.map((c) => (c ? [c.date, c.count, c.level] : null))),
  totalInRange: graph.totalInRange,
  maxCount: graph.maxCount,
  monthLabels: graph.monthLabels,
  rangeDays: graph.rangeDays,
  window: daysInGraphWindow([{ date: '2025-09-15', count: 1 }, { date: '2025-09-16', count: 1 }, { date: '2026-09-15', count: 1 }, { date: '2026-09-16', count: 1 }], new Date(NOW)).map((d) => d.date),
};

const totals: unknown[] = [
  null,
  { raisedUsd: 1219, goalUsd: 2000, pastGoalsUsd: [1000], source: 'live' },
  { raisedUsd: '1219.75', goalUsd: '5000.000', pastGoalsUsd: [1000, 1000, 'x', 0.5, 2500, 7000], source: 'record', updatedAt: '2026-08-03T10:00:00Z' },
  { raisedUsd: -1, goalUsd: 100 },
  { raisedUsd: 2500, goalUsd: 1000, pastGoalsUsd: [500, 1000] },
];
const fundraiser = {
  totals: totals.map((t) => {
    const parsed = parseFundraiserTotal(t);
    return { parsed, progress: progressPercent(parsed), checkpoints: goalCheckpoints(parsed), note: checkpointNote(goalCheckpoints(parsed)) };
  }),
  records: [
    { raisedUsd: 12.9, goalUsd: 1000, updatedAt: '2026-08-03T10:00:00Z', pastGoalsUsd: [500] },
    { raisedUsd: 12, goalUsd: 0, updatedAt: '2026-08-03T10:00:00Z' },
    { raisedUsd: 12, goalUsd: 10, updatedAt: 'nope' },
  ].map((r) => parseFundraiserRecord(r)),
  usd: [0, 1, 999, 1000, 1219.6, -5, 1234567].map((n) => [n, formatUsd(n)]),
};

const donorRecords = [
  { subject: 'did:plc:b', handle: 'Bee.Example', createdAt: '2026-08-01T00:00:00Z' },
  { subject: 'did:plc:a', createdAt: '2026-08-01T00:00:00Z' },
  { subject: 'did:plc:c', handle: 'not a handle', createdAt: '2026-09-01T00:00:00Z' },
  { subject: 'nope', createdAt: '2026-09-01T00:00:00Z' },
  { subject: 'did:plc:d', createdAt: 'garbage' },
].map((r) => parseDonorRecord(r));
const donors = {
  parsed: donorRecords,
  sorted: donorRecords.filter((r) => r !== null).sort(byNewestFirst).map((r) => r!.subject),
  isDid: ['did:plc:abc', 'did:web:example.com', 'did:PLC:abc', 'did:plc:', 'nope'].map((d) => [d, isDid(d)]),
  isHandle: ['a.b', 'Alice.Example', 'nodot', '-a.com', 'a'.repeat(250) + '.com'].map((h) => [h, isHandle(h)]),
};

function item(uri: string, upvotes: number, downvotes: number, replyCount: number, createdAt: string) {
  return {
    uri, cid: 'c', author: { did: 'did:plc:x', handle: null, displayName: null, avatar: null }, title: uri, body: null,
    tags: [], createdAt, imageCount: 0, upvotes, downvotes, replyCount, status: null,
  };
}
const boardItems = [
  item('at://x/d/1', 5, 1, 0, '2026-09-01T00:00:00Z'),
  item('at://x/d/2', 4, 0, 9, '2026-09-02T00:00:00Z'),
  item('at://x/d/3', 4, 0, 9, '2026-09-02T00:00:00Z'),
  item('at://x/d/4', 0, 3, 2, 'bad'),
  item('at://x/d/5', 4, 0, 1, '2026-09-10T00:00:00Z'),
];
const feedback = {
  top: sortItems(boardItems, 'top').map((i) => i.uri),
  new: sortItems(boardItems, 'new').map((i) => i.uri),
  discussed: sortItems(boardItems, 'discussed').map((i) => i.uri),
};

const updateStats = {
  totalCount: 3324, flushesPerDay: 6, totalFlushers: 271, monthlyActiveFlushers: 21, dailyActiveFlushers: 4.1, newFlushers: 9,
  emojiStats: [{ emoji: '🚽', count: 859 }],
  emojiTrends: [{ emoji: '💩', count: 46, prevCount: 67, delta: -21, pctChange: -31.3 }],
  leaderboard: [{ did: 'did:plc:a', count: 1102, handle: 'xan.lol' }],
  leaderboard30d: [{ did: 'did:plc:b', count: 46, handle: 'zschamis.com' }],
};
const lines = updateLines(updateStats, { raisedUsd: 1219, goalUsd: 2000, pastGoalsUsd: [1000], source: 'live' });
const linesNoStats = updateLines(null, null);
const draft = buildUpdate(lines, new Set(['lead', 'scale', 'month', 'emoji', 'fundraiser']), 'https://flushes.app');
const update = { lines, linesNoStats, draft, measure: measureUpdate(draft) };

const scopes = {
  scope: SCOPE,
  grants: [
    [SCOPE, 'im.flushing.preferences'],
    ['atproto repo:im.flushing.right.now', 'im.flushing.preferences'],
    ['repo:im.flushing.right.nowhere', 'im.flushing.right.now'],
    ['atproto repo:im.flushing.preferences?action=create', 'im.flushing.preferences'],
    ['  atproto\nrepo:im.flushing.preferences  ', 'im.flushing.preferences'],
    [SCOPE, 'app.userinput.discussion'],
  ].map(([g, c]) => [g, c, grantsCollection(g, c)]),
};

process.stdout.write(
  JSON.stringify({ now: NOW, text, time, order, threads, hashes, milestones, preferences, accounts, achievements, charts, contribution, fundraiser, donors, feedback, update, scopes }, null, 1),
);
