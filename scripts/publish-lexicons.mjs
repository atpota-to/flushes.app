// Publishes everything under `lexicons/` to the site account's PDS as
// `com.atproto.lexicon.schema` records, so that the rest of the network can
// resolve `im.flushing.*` instead of guessing at it.
//
//   node scripts/publish-lexicons.mjs --check      pre-flight only, writes nothing
//   node scripts/publish-lexicons.mjs              publish (and verify afterwards)
//   node scripts/publish-lexicons.mjs im.flushing.reply    just that one
//
// Environment:
//
//   FLUSHES_APP_PASSWORD   required to publish; an app password, not the
//                          account password. --check does not need it.
//   FLUSHES_IDENTIFIER     defaults to flushes.app
//   FLUSHES_PDS            defaults to https://pds.atpota.to
//
// == The two halves of publication ==
//
// A published lexicon is a DNS record plus a repo record, and both have to
// agree or the schema is invisible.
//
// The DNS half establishes authority. An NSID's authority domain is the NSID
// with its final segment dropped and the rest reversed, and a TXT record at
// `_lexicon.<that domain>` names the DID allowed to publish it. Resolvers do
// not recurse up or down the hierarchy, so `im.flushing.reaction` and
// `im.flushing.right.now` need *separate* records:
//
//   _lexicon.flushing.im         covers im.flushing.reaction, .reply,
//                                .fundraiser, .authFullClient
//   _lexicon.right.flushing.im   covers im.flushing.right.now
//
// One record at `_lexicon.flushing.im` does not cover the flush lexicon, and
// the failure is silent: three schemas resolve, the fourth reads as
// unpublished. Bluesky's own zone is laid out this way, with the same DID
// repeated at `_lexicon.bsky.app`, `_lexicon.feed.bsky.app` and
// `_lexicon.actor.bsky.app`. Catching that mistake before it ships is most of
// why this script has a --check mode.
//
// The repo half is the schema itself: a record in the named DID's repo, in
// collection `com.atproto.lexicon.schema`, with the NSID as its record key.
// The record body is the lexicon document as written in `lexicons/`, whose
// `id` must equal the record key.
//
// == Publication is a commitment ==
//
// Nothing validates `im.flushing.*` today because nothing can resolve it.
// Once these records are live, validators can, and the schema evolution rules
// only allow adding optional fields from then on: no removing required
// fields, no renaming, no changing a type. Anything else needs a new NSID,
// which strands every record already written under the old one. Read the JSON
// before running this the first time, not after.

import { readdir, readFile } from 'node:fs/promises';
import { resolveTxt } from 'node:dns/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LEXICON_DIR = join(ROOT, 'lexicons');
const COLLECTION = 'com.atproto.lexicon.schema';

const PDS = process.env.FLUSHES_PDS ?? 'https://pds.atpota.to';
const IDENTIFIER = process.env.FLUSHES_IDENTIFIER ?? 'flushes.app';

const argv = process.argv.slice(2);
const CHECK_ONLY = argv.includes('--check');
const SKIP_DNS = argv.includes('--no-dns-check');
const ONLY = argv.filter((a) => !a.startsWith('--'));

/** The authority domain for an NSID: drop the final segment, reverse the rest. */
function authorityDomain(nsid) {
  return nsid.split('.').slice(0, -1).reverse().join('.');
}

/** Every *.json under lexicons/, as { path, nsid, doc }. */
async function loadLexicons() {
  const out = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
      } else if (entry.name.endsWith('.json')) {
        const doc = JSON.parse(await readFile(path, 'utf8'));
        // The directory layout mirrors the NSID, so the path is a second
        // opinion on what `id` claims to be. Disagreement means one of the
        // two was edited and the other forgotten.
        const fromPath = relative(LEXICON_DIR, path).replace(/\.json$/, '').split(sep).join('.');
        out.push({ path: relative(ROOT, path), nsid: fromPath, doc });
      }
    }
  }
  await walk(LEXICON_DIR);
  return out.sort((a, b) => a.nsid.localeCompare(b.nsid));
}

/** Structural problems that would publish a schema nobody can use. */
function validate({ path, nsid, doc }) {
  const problems = [];
  if (doc.lexicon !== 1) problems.push(`"lexicon" is ${JSON.stringify(doc.lexicon)}, must be 1`);
  if (doc.id !== nsid) problems.push(`"id" is ${JSON.stringify(doc.id)} but the path says ${nsid}`);
  if (doc.id?.includes('#')) problems.push(`"id" must be a bare NSID, no fragment`);
  if (!doc.defs || typeof doc.defs !== 'object') problems.push(`no "defs" object`);
  if (doc.defs && !doc.defs.main) problems.push(`no "main" def`);
  return problems.map((p) => `${path}: ${p}`);
}

/**
 * TXT lookup for a name, as a flat list of record strings.
 *
 * Node's resolver is tried first and DNS-over-HTTPS is the fallback, because
 * plenty of networks hand out a resolver that answers A records and drops
 * everything else, and a lexicon check that silently reports "no record" on
 * such a network is worse than no check.
 */
async function txtRecords(name) {
  try {
    return (await resolveTxt(name)).map((chunks) => chunks.join(''));
  } catch (err) {
    // ENOTFOUND and ENODATA are answers: the name exists with no TXT, or does
    // not exist. Anything else is the resolver itself failing, and DoH is the
    // second opinion.
    if (err.code === 'ENOTFOUND' || err.code === 'ENODATA') return [];
  }
  const res = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=TXT`);
  if (!res.ok) throw new Error(`DoH lookup for ${name} failed: ${res.status}`);
  const body = await res.json();
  return (body.Answer ?? []).map((a) => String(a.data).replace(/^"|"$/g, ''));
}

/** The DID a `_lexicon` record names, or null if there is no such record. */
async function lexiconAuthority(domain) {
  const records = await txtRecords(`_lexicon.${domain}`);
  const dids = records.filter((r) => r.startsWith('did=')).map((r) => r.slice(4).trim());
  if (dids.length > 1) throw new Error(`_lexicon.${domain} has ${dids.length} did= records; must have exactly one`);
  return dids[0] ?? null;
}

async function xrpc(method, { body, token, params } = {}) {
  const url = new URL(`/xrpc/${method}`, PDS);
  for (const [k, v] of Object.entries(params ?? {})) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(`${method} → ${res.status} ${json.error ?? ''} ${json.message ?? text}`);
  return json;
}

async function main() {
  const all = await loadLexicons();
  const lexicons = ONLY.length ? all.filter((l) => ONLY.includes(l.nsid)) : all;

  if (ONLY.length) {
    const missing = ONLY.filter((n) => !all.some((l) => l.nsid === n));
    if (missing.length) throw new Error(`no lexicon file for: ${missing.join(', ')}`);
  }
  if (!lexicons.length) throw new Error(`no lexicons found under ${relative(ROOT, LEXICON_DIR)}/`);

  const problems = lexicons.flatMap(validate);
  if (problems.length) {
    for (const p of problems) console.error(`  ✗ ${p}`);
    throw new Error(`${problems.length} lexicon(s) are malformed; nothing was published`);
  }

  console.log(`${lexicons.length} lexicon(s), PDS ${PDS}, account ${IDENTIFIER}\n`);
  for (const l of lexicons) {
    const kinds = Object.values(l.doc.defs).map((d) => d.type).join(', ');
    console.log(`  ${l.nsid.padEnd(30)} ${kinds}`);
  }

  // Authority check. Grouped by domain because several NSIDs usually share
  // one, and the point is to show the operator the exact set of TXT records
  // the whole lexicons/ directory requires.
  const domains = [...new Set(lexicons.map((l) => authorityDomain(l.nsid)))].sort();
  const authorities = new Map();
  let dnsFailed = false;

  if (SKIP_DNS) {
    console.log('\nDNS check skipped (--no-dns-check).');
  } else {
    console.log('\nAuthority:');
    for (const domain of domains) {
      const covers = lexicons.filter((l) => authorityDomain(l.nsid) === domain).map((l) => l.nsid);
      const did = await lexiconAuthority(domain);
      authorities.set(domain, did);
      if (did) {
        console.log(`  ✓ _lexicon.${domain} → ${did}`);
      } else {
        dnsFailed = true;
        console.log(`  ✗ _lexicon.${domain} has no did= TXT record`);
        console.log(`      needed by: ${covers.join(', ')}`);
      }
    }
  }

  // Signing in even for --check, because the useful form of the authority
  // check is "does the DNS point at the repo these records are going into",
  // and that question needs the DID on both sides.
  let session = null;
  const appPassword = process.env.FLUSHES_APP_PASSWORD;
  if (appPassword) {
    session = await xrpc('com.atproto.server.createSession', {
      body: { identifier: IDENTIFIER, password: appPassword },
    });
    console.log(`\nSigned in as ${session.handle} (${session.did}).`);
  } else if (CHECK_ONLY) {
    console.log('\nFLUSHES_APP_PASSWORD not set; skipping the sign-in and DID-match check.');
  } else {
    throw new Error('FLUSHES_APP_PASSWORD is required to publish (use --check to dry-run without it)');
  }

  if (session) {
    for (const [domain, did] of authorities) {
      if (did && did !== session.did) {
        throw new Error(
          `_lexicon.${domain} names ${did}, but this session is ${session.did}. ` +
            `Publishing here would put the schema in a repo the DNS does not point at.`,
        );
      }
    }
  }

  if (dnsFailed && !CHECK_ONLY) {
    throw new Error(
      'Some authority domains have no _lexicon TXT record, so those schemas would publish ' +
        'unresolvable. Add the records above (value: `did=' + (session?.did ?? '<your did>') + '`) ' +
        'or pass --no-dns-check to publish anyway and add DNS afterwards.',
    );
  }

  if (CHECK_ONLY) {
    console.log(dnsFailed ? '\nCheck finished with missing DNS records.' : '\nCheck passed.');
    process.exitCode = dnsFailed ? 1 : 0;
    return;
  }

  console.log('\nPublishing:');
  for (const { nsid, doc } of lexicons) {
    // Compare before writing. putRecord on identical content still produces a
    // commit and a firehose event, and re-running this script should be quiet.
    let existing = null;
    try {
      existing = (await xrpc('com.atproto.repo.getRecord', {
        params: { repo: session.did, collection: COLLECTION, rkey: nsid },
      })).value;
    } catch {
      // No such record yet.
    }

    const record = { $type: COLLECTION, ...doc };
    if (existing && JSON.stringify(sorted(stripType(existing))) === JSON.stringify(sorted(doc))) {
      console.log(`  = ${nsid} (unchanged)`);
      continue;
    }

    const res = await xrpc('com.atproto.repo.putRecord', {
      token: session.accessJwt,
      body: { repo: session.did, collection: COLLECTION, rkey: nsid, record },
    });
    console.log(`  ${existing ? '↻' : '+'} ${nsid}  ${res.cid}`);
  }

  // Verification walks the path an outside resolver walks, rather than just
  // reading back from the PDS we happen to be talking to: TXT record for the
  // authority, DID document for the PDS, then the record itself.
  if (SKIP_DNS) {
    console.log('\nSkipping resolution check (--no-dns-check).');
    return;
  }
  console.log('\nResolving as an outside client would:');
  for (const { nsid } of lexicons) {
    const did = await lexiconAuthority(authorityDomain(nsid));
    const doc = await (await fetch(`https://plc.directory/${did}`)).json();
    const endpoint = doc.service?.find((s) => s.id === '#atproto_pds')?.serviceEndpoint;
    const url = `${endpoint}/xrpc/com.atproto.repo.getRecord?repo=${did}&collection=${COLLECTION}&rkey=${nsid}`;
    const res = await fetch(url);
    console.log(`  ${res.ok ? '✓' : '✗'} at://${did}/${COLLECTION}/${nsid}`);
    if (!res.ok) process.exitCode = 1;
  }
}

/** The stored record carries a $type the source file does not. */
function stripType({ $type, ...rest }) {
  return rest;
}

/** Key order is not meaningful in a lexicon, so compare without it. */
function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, sorted(value[k])]));
  }
  return value;
}

main().catch((err) => {
  console.error(`\n${err.message}`);
  process.exit(1);
});
