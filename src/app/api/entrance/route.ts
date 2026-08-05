/**
 * How the front door is set right now, from the site account's repo.
 *
 * The build already baked a copy of this — see lib/entrance-snapshot — and
 * every visitor is looking at that copy before this route is called. What this
 * answers is the one question the snapshot cannot: has it changed since the
 * deploy? So publishing from /admin reaches people on their next visit rather
 * than on the next build.
 *
 * Both reads are one request each, at most once per cache window for the whole
 * site. Nothing here runs per visitor.
 *
 * Failure is always 200 with `config: null`. To the caller, "the PDS is down",
 * "there is no record" and "the record is gibberish" all mean the same thing:
 * there is nothing newer than the snapshot, keep showing the snapshot. A 5xx
 * would turn somebody else's outage into a broken front page.
 */

import { NextResponse } from 'next/server';
import { getRecord } from '@/lib/pds';
import { ADMIN_DID } from '@/lib/fundraiser';
import { ENTRANCE_NSID, ENTRANCE_NOTE_NSID } from '@/lib/oauth/scopes';
import {
  parseEntranceConfig,
  parseUpdateNote,
  type EntranceConfig,
  type UpdateNote,
} from '@/lib/entrance';

/** See the note on the fundraiser route: one cache, at the edge, stated here. */
export const dynamic = 'force-dynamic';

/**
 * A minute.
 *
 * Shorter than the fundraiser's five, because this is the control that closes
 * the site. Somebody putting the tape up wants it up now, and a minute is the
 * longest anybody should have to wait to find out the bathroom is shut.
 */
const MAX_AGE = 60;

/** A hung PDS must not hold a request open. */
const TIMEOUT_MS = 6000;

interface Payload {
  config: EntranceConfig | null;
  note: UpdateNote | null;
}

/** at://did/collection/rkey, ours only. */
function rkeyFromUri(uri: string): string | null {
  const match = /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(uri);
  if (!match) return null;
  if (match[1] !== ADMIN_DID || match[2] !== ENTRANCE_NOTE_NSID) return null;
  return match[3];
}

export async function GET() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const payload: Payload = { config: null, note: null };

  try {
    const record = await getRecord(
      ADMIN_DID,
      ENTRANCE_NSID,
      'self',
      controller.signal,
    );
    if (record) {
      const config = parseEntranceConfig(record.value);
      payload.config = config;

      const rkey = config.noteUri ? rkeyFromUri(config.noteUri) : null;
      if (rkey) {
        const noteRecord = await getRecord(
          ADMIN_DID,
          ENTRANCE_NOTE_NSID,
          rkey,
          controller.signal,
        );
        if (noteRecord && config.noteUri) {
          payload.note = parseUpdateNote(config.noteUri, noteRecord.value);
        }
      }
    }
  } catch {
    // Left as nulls. The snapshot is the answer.
  } finally {
    clearTimeout(timer);
  }

  return NextResponse.json(payload, {
    headers: {
      'Cache-Control': `public, s-maxage=${MAX_AGE}, stale-while-revalidate=${MAX_AGE * 4}`,
    },
  });
}
