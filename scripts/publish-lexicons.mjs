#!/usr/bin/env node
/**
 * Publishes everything in `lexicons/` to the Flushes account's repo as
 * `com.atproto.lexicon.schema` records, one record per file, and deletes the
 * records of files that are no longer there.
 *
 * A Lexicon in this repo is documentation until somebody puts it somewhere
 * addressable. `com.atproto.lexicon.schema` is that somewhere: the schema
 * document goes into the authority's repo at a record key that *is* the NSID,
 * so `im.flushing.reaction` is fetchable at
 * `at://did:plc:omyqslmybfah7a5shue7hnqz/com.atproto.lexicon.schema/im.flushing.reaction`
 * by anything that wants to know what shape a Flushes record has, without
 * cloning this repo or trusting a copy someone pasted into a gist.
 *
 * `putRecord` rather than `createRecord`, because the record key is known
 * ahead of time and re-running this must be a no-op rather than a duplicate.
 * A record is only written when its canonical JSON differs from what is
 * already in the repo: the PDS reorders object keys on the CBOR round-trip, so
 * comparison sorts keys before comparing and a formatting-only change to a
 * file produces no write.
 *
 * Deletion is the half that needs a guard. This account's repo is not ours
 * alone to sweep, so anything outside the `im.flushing` namespace is reported
 * and left alone; only a schema we would have published, and no longer would,
 * is deleted.
 *
 * Environment:
 *
 *   LEXICON_PUBLISH_APP_PASSWORD   an app password for the account below.
 *                                  Absent means skip, quietly and successfully.
 *   LEXICON_PUBLISH_IDENTIFIER     handle or DID to publish as.
 *                                  Defaults to `flushes.app`.
 *   LEXICON_PUBLISH_PDS            skip identity resolution and use this host.
 *
 * Flags: --dry-run, --no-prune, --force, --soft, --quiet. `--dry-run` needs no
 * password, because listing what is published is a public read; anybody with
 * the repo can check the live schemas against this tree.
 *
 * On Vercel this runs from `npm run build` with `--soft`, and only on
 * production deployments: a preview build publishing its branch's lexicons
 * would overwrite the live schemas with whatever is being tried out that
 * afternoon. `--soft` because a schema that failed to publish is worth
 * shouting about in the build log, and is not worth failing a deploy of the
 * site over.
 */

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Where the schema documents live, one file per NSID. */
export const LEXICON_DIR = path.join(HERE, '..', 'lexicons');

/** The collection a published schema goes in. */
export const SCHEMA_COLLECTION = 'com.atproto.lexicon.schema';

/**
 * The namespace this script owns. A record in the target repo whose key falls
 * outside it was published by something else and is never deleted here.
 */
export const NAMESPACE = 'im.flushing';

/** Who to publish as when the environment doesn't say. */
const DEFAULT_IDENTIFIER = 'flushes.app';

// ---------------------------------------------------------------------------
// Reading the tree
// ---------------------------------------------------------------------------

/**
 * The NSID a file path declares, by construction: `im/flushing/right/now.json`
 * is `im.flushing.right.now`.
 *
 * The point of deriving it rather than reading `id` is that both exist, so
 * they can disagree; `loadLexicons` fails on a file where they do, which is
 * the only way a typo in either one gets caught before it is a published
 * record at the wrong key.
 */
export function nsidFromPath(relativePath) {
  return relativePath
    .split(path.sep)
    .join('/')
    .replace(/\.json$/, '')
    .split('/')
    .join('.');
}

/** Is `rkey` the namespace itself or something inside it? */
export function isInNamespace(rkey, namespace = NAMESPACE) {
  return rkey === namespace || rkey.startsWith(`${namespace}.`);
}

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile() && entry.name.endsWith('.json')) yield full;
  }
}

/**
 * Every schema in the tree, as the record it would be published as.
 *
 * Throws rather than skipping on anything malformed. A schema that silently
 * fails to publish is worse than a build that stops: the record left in the
 * repo is the previous version, and nothing anywhere says so.
 */
export async function loadLexicons(dir = LEXICON_DIR) {
  const lexicons = [];

  for await (const file of walk(dir)) {
    const relative = path.relative(dir, file);
    const expected = nsidFromPath(relative);

    let doc;
    try {
      doc = JSON.parse(await readFile(file, 'utf8'));
    } catch (cause) {
      throw new Error(`${relative}: not valid JSON (${cause.message})`);
    }

    if (doc.lexicon !== 1) {
      throw new Error(`${relative}: "lexicon" must be 1, got ${JSON.stringify(doc.lexicon)}`);
    }
    if (doc.id !== expected) {
      throw new Error(`${relative}: "id" is ${JSON.stringify(doc.id)}, but its path says ${expected}`);
    }
    if (!doc.defs || typeof doc.defs !== 'object') {
      throw new Error(`${relative}: no "defs"`);
    }

    lexicons.push({ nsid: expected, file: relative, record: { ...doc, $type: SCHEMA_COLLECTION } });
  }

  const seen = new Set();
  for (const { nsid, file } of lexicons) {
    if (seen.has(nsid)) throw new Error(`${file}: ${nsid} is declared twice`);
    seen.add(nsid);
  }

  return lexicons.sort((a, b) => a.nsid.localeCompare(b.nsid));
}

// ---------------------------------------------------------------------------
// Diffing
// ---------------------------------------------------------------------------

/**
 * JSON with object keys in sorted order, for comparing a local document
 * against the one that came back from the PDS.
 *
 * Needed because the round-trip through CBOR does not preserve key order: the
 * `id`-then-`defs` of a file comes back as whatever order the repo stored, so
 * comparing `JSON.stringify` output would rewrite every record on every run.
 */
export function canonical(value) {
  if (value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const body = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',');
    return `{${body}}`;
  }
  return JSON.stringify(value);
}

/**
 * What to do, given the tree and the repo. Pure, so the interesting half is
 * testable without a PDS.
 *
 * `foreign` is the escape hatch: records in the target collection that this
 * script did not put there. They are counted and named, never touched.
 * `stale` holds what `--no-prune` spared, so declining to delete something is
 * still reported rather than looking like there was nothing to delete.
 */
export function planSync({ local, remote, namespace = NAMESPACE, prune = true }) {
  const plan = { create: [], update: [], unchanged: [], remove: [], stale: [], foreign: [] };
  const byRkey = new Map(remote.map((record) => [record.rkey, record.value]));

  for (const lexicon of local) {
    const published = byRkey.get(lexicon.nsid);
    if (!published) plan.create.push(lexicon);
    else if (canonical(published) !== canonical(lexicon.record)) plan.update.push(lexicon);
    else plan.unchanged.push(lexicon);
  }

  const declared = new Set(local.map((lexicon) => lexicon.nsid));
  for (const record of remote) {
    if (declared.has(record.rkey)) continue;
    if (!isInNamespace(record.rkey, namespace)) plan.foreign.push(record);
    else if (prune) plan.remove.push(record);
    else plan.stale.push(record);
  }

  return plan;
}

// ---------------------------------------------------------------------------
// Identity and XRPC
// ---------------------------------------------------------------------------

const USER_AGENT = 'flushes.app publish-lexicons';

async function getJson(url, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: { accept: 'application/json', 'user-agent': USER_AGENT, ...init.headers },
  });
  const text = await response.text();

  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`${url}: ${response.status}, and the body was not JSON`);
  }
  if (!response.ok) {
    const detail = body.message || body.error || response.statusText;
    throw new Error(`${url}: ${response.status} ${detail}`);
  }
  return body;
}

/**
 * Handle to DID, by the two mechanisms the spec defines, in the order it
 * defines them.
 *
 * The well-known lookup checks that what came back is a DID rather than
 * trusting a 200. Flushes is a Next app that renders an HTML 404 page for
 * unknown paths, so `/.well-known/atproto-did` on this very domain answers
 * 200-with-HTML; a resolver that skipped the check would take the first 40
 * bytes of a `<!DOCTYPE html>` as an identity.
 */
async function resolveHandle(handle) {
  const dns = await getJson(
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(`_atproto.${handle}`)}&type=TXT`,
    { headers: { accept: 'application/dns-json' } },
  ).catch(() => null);

  for (const answer of dns?.Answer ?? []) {
    const match = /^"?did=(did:[a-z]+:[^"\s]+)"?$/.exec(String(answer.data).trim());
    if (match) return match[1];
  }

  const response = await fetch(`https://${handle}/.well-known/atproto-did`, {
    headers: { 'user-agent': USER_AGENT },
  }).catch(() => null);
  const text = (await response?.text().catch(() => ''))?.trim() ?? '';
  if (response?.ok && /^did:[a-z]+:\S+$/.test(text)) return text;

  throw new Error(`could not resolve the handle ${handle} to a DID`);
}

async function resolveDidDocument(did) {
  if (did.startsWith('did:plc:')) {
    return getJson(`https://plc.directory/${encodeURIComponent(did)}`);
  }
  if (did.startsWith('did:web:')) {
    const domain = decodeURIComponent(did.slice('did:web:'.length));
    return getJson(`https://${domain}/.well-known/did.json`);
  }
  throw new Error(`unsupported DID method: ${did}`);
}

/**
 * The DID to publish into and the host it lives on, from an identifier that
 * may be either form.
 *
 * `LEXICON_PUBLISH_PDS` overrides only the host, never the DID: knowing which
 * repo is being written to is the whole safety property here, and a host set
 * by hand is usually somebody testing against a scratch PDS.
 */
async function resolveAccount(identifier) {
  const did = identifier.startsWith('did:') ? identifier : await resolveHandle(identifier);

  const override = process.env.LEXICON_PUBLISH_PDS?.replace(/\/+$/, '');
  if (override) return { did, host: override };

  const document = await resolveDidDocument(did);
  const service = (document.service ?? []).find(
    (entry) => entry.id === '#atproto_pds' || entry.id.endsWith('#atproto_pds'),
  );
  if (!service?.serviceEndpoint) {
    throw new Error(`${did} has no #atproto_pds service endpoint`);
  }
  return { did, host: String(service.serviceEndpoint).replace(/\/+$/, '') };
}

function xrpc(host, nsid, { method = 'GET', params, body, token } = {}) {
  const url = new URL(`/xrpc/${nsid}`, host);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  return getJson(url.toString(), {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

/** Every record in the schema collection, following the cursor to the end. */
async function listPublished(host, did) {
  const records = [];
  let cursor;

  do {
    const page = await xrpc(host, 'com.atproto.repo.listRecords', {
      params: { repo: did, collection: SCHEMA_COLLECTION, limit: 100, cursor },
    });
    for (const record of page.records ?? []) {
      records.push({ rkey: record.uri.split('/').pop(), cid: record.cid, value: record.value });
    }
    cursor = page.cursor;
  } while (cursor);

  return records;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function describe(plan) {
  return [
    `${plan.create.length} to add`,
    `${plan.update.length} changed`,
    `${plan.remove.length} to delete`,
    `${plan.unchanged.length} unchanged`,
  ].join(', ');
}

async function main(argv) {
  const flags = new Set(argv.slice(2));
  const dryRun = flags.has('--dry-run');
  const prune = !flags.has('--no-prune');
  const quiet = flags.has('--quiet');
  const log = quiet ? () => {} : (...args) => console.log('[lexicons]', ...args);

  const password = process.env.LEXICON_PUBLISH_APP_PASSWORD;
  const identifier = process.env.LEXICON_PUBLISH_IDENTIFIER || DEFAULT_IDENTIFIER;

  // A Vercel build that is not the production one publishes nothing: the
  // records are the network's copy of the live schemas, and a preview deploy
  // is by definition not live. --force is for running this by hand.
  const vercelEnv = process.env.VERCEL_ENV;
  if (vercelEnv && vercelEnv !== 'production' && !flags.has('--force')) {
    log(`skipped: VERCEL_ENV is "${vercelEnv}", so this deploy does not publish schemas`);
    return;
  }
  if (!password && !dryRun) {
    log('skipped: LEXICON_PUBLISH_APP_PASSWORD is not set');
    return;
  }

  const local = await loadLexicons();
  log(`${local.length} schemas in lexicons/`);

  const { did, host } = await resolveAccount(identifier);
  log(`${identifier} is ${did} on ${host}`);

  // Sign in before reading, so a wrong password costs one request rather than
  // a full diff. Skipped entirely on a dry run: listRecords is public, which
  // is what lets anybody check the live schemas against this tree without
  // holding the account's credentials.
  let token = null;
  if (!dryRun) {
    const session = await xrpc(host, 'com.atproto.server.createSession', {
      method: 'POST',
      body: { identifier, password },
    });
    if (session.did !== did) {
      throw new Error(
        `signed in as ${session.did}, but ${identifier} resolves to ${did}; refusing to write`,
      );
    }
    token = session.accessJwt;
  }

  const remote = await listPublished(host, did);
  const plan = planSync({ local, remote, prune });
  log(describe(plan));

  for (const record of plan.foreign) {
    log(`  leaving ${record.rkey} alone: outside ${NAMESPACE}`);
  }
  for (const record of plan.stale) {
    log(`  keeping ${record.rkey} despite having no file: --no-prune`);
  }

  if (dryRun) {
    for (const lexicon of [...plan.create, ...plan.update]) log(`  would write ${lexicon.nsid}`);
    for (const record of plan.remove) log(`  would delete ${record.rkey}`);
    log('dry run: nothing was written');
    return;
  }

  for (const lexicon of [...plan.create, ...plan.update]) {
    await xrpc(host, 'com.atproto.repo.putRecord', {
      method: 'POST',
      token,
      body: {
        repo: did,
        collection: SCHEMA_COLLECTION,
        rkey: lexicon.nsid,
        record: lexicon.record,
      },
    });
    log(`  wrote ${lexicon.nsid}`);
  }

  for (const record of plan.remove) {
    await xrpc(host, 'com.atproto.repo.deleteRecord', {
      method: 'POST',
      token,
      body: { repo: did, collection: SCHEMA_COLLECTION, rkey: record.rkey },
    });
    log(`  deleted ${record.rkey}`);
  }

  const written = plan.create.length + plan.update.length + plan.remove.length;
  log(written === 0 ? 'already up to date' : `done: ${written} record(s) changed`);
}

// `import.meta.url` only matches when this file was run rather than imported,
// which is what keeps the test file from starting a publish.
if (process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`) {
  main(process.argv).catch((error) => {
    const soft = process.argv.includes('--soft');
    console.error(`[lexicons] ${error.message}`);
    if (!soft) process.exit(1);
    console.error('[lexicons] --soft: carrying on, the schemas in the repo are unchanged');
  });
}
