/**
 * Every reaction on one flush, hydrated from the reactors' own repositories.
 *
 * Two steps, and they answer different questions. Constellation tells us
 * *which* records point at this flush — it stores backlinks, not bodies — so
 * a second pass reads each `im.flushing.reaction` record from the repo that
 * wrote it to find out which emoji it carries. That second pass is the whole
 * cost of this route: one PDS round trip per reactor, against servers we do
 * not control.
 *
 * The discipline that follows from that is: eight requests in flight, a five
 * second budget for the lot, and a failure skips one reaction rather than the
 * response. A reactor whose PDS is down disappears from the list; everyone
 * else still renders.
 *
 * Note that `total` comes from Constellation, so it can exceed
 * `reactions.length` — records past the limit, records we could not fetch in
 * budget, and records dropped for carrying an emoji outside the palette are
 * all counted there and absent here. That is intentional: the count is the
 * truthful one, the list is the one we can vouch for.
 *
 * `indexAvailable` is false when Constellation could not be reached at all. It
 * exists because "nobody reacted" and "we cannot see the index" must not look
 * the same to a client holding an optimistic reaction it just wrote — but the
 * discriminator is a field rather than a 5xx, so the response is the shape the
 * contract promises whatever happened, and a client reads one boolean instead
 * of branching on status codes. `/api/flush/replies` and
 * `/api/flush/interactions` carry the same field with the same meaning.
 */

import { NextRequest, NextResponse } from 'next/server';
import { collectLinks, REACTION_SUBJECT_PATH } from '@/lib/constellation';
import { FLUSHING_NSID, REACTION_NSID } from '@/lib/oauth/scopes';
import { getRecord, isRecord, mapWithConcurrency, resolveDidToHandleCached } from '@/lib/pds';
import { isAllowedReactionEmoji } from '@/lib/reaction-emoji';
import { parseAtUri } from '@/lib/types/flush';
import type { HydratedReaction } from '@/lib/types/interactions';

export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 200;

/** Requests in flight while hydrating. Enough to be quick, few enough to be polite. */
const CONCURRENCY = 8;

/** Wall-clock budget for hydration and handle resolution together. */
const HYDRATION_BUDGET_MS = 5000;

/** Separate budget for the Constellation listing, which happens first. */
const LISTING_BUDGET_MS = 5000;

/**
 * Short enough that a reaction shows up for everyone else within seconds of
 * being written, long enough that a popular flush is not re-hydrated per
 * viewer.
 */
const CACHE_CONTROL = 'public, s-maxage=15, stale-while-revalidate=60';

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  const uri = params.get('uri');
  if (!uri) return badRequest('uri is required');

  const parsed = parseAtUri(uri);
  if (!parsed || parsed.collection !== FLUSHING_NSID) {
    // This string becomes the `target` of an outbound query, so it is held to
    // one shape and nothing else.
    return badRequest('uri must be an at:// uri for a flush');
  }

  const limit = parseLimit(params.get('limit'));

  const listing = new AbortController();
  const listingTimer = setTimeout(() => listing.abort(), LISTING_BUDGET_MS);
  let links;
  try {
    links = await collectLinks(uri, REACTION_NSID, REACTION_SUBJECT_PATH, limit, listing.signal);
  } finally {
    clearTimeout(listingTimer);
  }

  // Constellation answered with nothing usable. The contracted shape still
  // comes back; `indexAvailable: false` is what stops the empty list being read
  // as "nobody reacted" and overwriting a reaction the user just made
  // optimistically. `no-store` because caching an outage at the CDN for 15s
  // would outlive the outage.
  if (!links) {
    return NextResponse.json(
      { reactions: [], byEmoji: [], total: 0, indexAvailable: false },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const budget = new AbortController();
  const budgetTimer = setTimeout(() => budget.abort(), HYDRATION_BUDGET_MS);

  try {
    // Group by repository before hydrating. One person reacting with three
    // emoji writes three records into one repo, and resolving that repo's PDS
    // once instead of three times is the difference between one plc.directory
    // lookup and three.
    const byDid = new Map<string, string[]>();
    for (const link of links.linkingRecords) {
      const rkeys = byDid.get(link.did);
      if (rkeys) rkeys.push(link.rkey);
      else byDid.set(link.did, [link.rkey]);
    }

    const perAuthor = await mapWithConcurrency(
      Array.from(byDid.entries()),
      CONCURRENCY,
      async ([did, rkeys]) => {
        const found: HydratedReaction[] = [];
        for (const rkey of rkeys) {
          if (budget.signal.aborted) break;
          const record = await getRecord(did, REACTION_NSID, rkey, budget.signal);
          if (!record) continue;
          const reaction = toHydratedReaction(uri, did, record.uri, record.value);
          if (reaction) found.push(reaction);
        }
        return found.length > 0 ? found : null;
      },
    );

    const reactions = perAuthor.flat();

    // Handles are decoration: a reaction with an unresolved author still
    // renders, as the DID. So they are resolved after the records, on whatever
    // is left of the same budget, and a miss is simply null.
    const authorDids = Array.from(new Set(reactions.map((reaction) => reaction.authorDid)));
    const handles = new Map(
      await mapWithConcurrency(
        authorDids,
        CONCURRENCY,
        async (did): Promise<[string, string | null] | null> => {
          if (budget.signal.aborted) return null;
          return [did, await resolveDidToHandleCached(did, budget.signal)];
        },
      ),
    );
    for (const reaction of reactions) {
      reaction.authorHandle = handles.get(reaction.authorDid) ?? null;
    }

    return NextResponse.json(
      { reactions, byEmoji: tallyEmoji(reactions), total: links.total, indexAvailable: true },
      { headers: { 'Cache-Control': CACHE_CONTROL } },
    );
  } finally {
    clearTimeout(budgetTimer);
  }
}

/**
 * Narrow one repo's record into a `HydratedReaction`, or drop it.
 *
 * Nothing enforces a lexicon on the way out of a PDS, so every field is
 * checked here. `subject.uri` is re-checked against the flush we asked about
 * even though Constellation matched on it — the record is the authority for
 * what it points at, and this is the only place the two claims can be
 * compared.
 */
function toHydratedReaction(
  subjectUri: string,
  authorDid: string,
  uri: string,
  value: unknown,
): HydratedReaction | null {
  if (!isRecord(value)) return null;

  const subject = value.subject;
  if (!isRecord(subject) || subject.uri !== subjectUri) return null;

  const { emoji, createdAt } = value;
  if (typeof emoji !== 'string' || !isAllowedReactionEmoji(emoji)) return null;
  if (typeof createdAt !== 'string' || !createdAt) return null;

  return {
    uri,
    authorDid,
    // Filled in by the caller once handles resolve; null is the honest value
    // until then and stays null if resolution fails.
    authorHandle: null,
    emoji,
    subjectUri,
    createdAt,
  };
}

/** Descending by count, then by emoji so equal counts don't shuffle per request. */
function tallyEmoji(reactions: HydratedReaction[]): { emoji: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const reaction of reactions) {
    counts.set(reaction.emoji, (counts.get(reaction.emoji) ?? 0) + 1);
  }
  return Array.from(counts, ([emoji, count]) => ({ emoji, count })).sort(
    (a, b) => b.count - a.count || a.emoji.localeCompare(b.emoji),
  );
}

/**
 * Clamp rather than reject.
 *
 * `limit` is a hint about how many reactions to hydrate, and the contract
 * describes it as "default 100, max 200" — the language of a bound, not of a
 * validation rule. Rejecting `?limit=1000` with a 400 turned a client asking
 * for too much into a reaction list that would not load at all, which is a
 * worse answer than the 200 it was going to get anyway. A missing, blank or
 * unparseable value falls back to the default; a number out of range is pulled
 * to the nearest bound. `uri` still 400s, because there is no sensible
 * substitute for a target we cannot use. Matches `/api/flush/replies`.
 */
function parseLimit(raw: string | null): number {
  if (raw === null || raw.trim() === '') return DEFAULT_LIMIT;
  const value = Number(raw);
  if (!Number.isFinite(value)) return DEFAULT_LIMIT;
  return Math.min(Math.max(Math.floor(value), 1), MAX_LIMIT);
}

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
}
