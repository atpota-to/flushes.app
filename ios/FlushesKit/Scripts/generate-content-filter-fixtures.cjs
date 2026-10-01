#!/usr/bin/env node
/**
 * Writes Tests/FlushesKitTests/Fixtures/content-filter.json: a corpus of
 * strings and what the website's own `src/lib/content-filter.ts` says about
 * each one. The Swift port is tested against this file, so "the app judges
 * text the way the site does" is checked rather than hoped for.
 *
 * Run from the repository root after `npm ci`:
 *
 *   npx rolldown src/lib/content-filter.ts --format cjs --platform node -o /tmp/content-filter.cjs
 *   node ios/FlushesKit/Scripts/generate-content-filter-fixtures.cjs /tmp/content-filter.cjs
 *
 * The corpus is every string literal in `src/lib/content-filter.test.ts`, the
 * same strings wrapped in a sentence, and the edge cases listed below. Lone
 * surrogates are deliberately absent: a Swift String cannot hold one, and
 * Foundation replaces them with U+FFFD when it decodes JSON, so the app never
 * hands the filter one to judge.
 */
const fs = require('node:fs');
const path = require('node:path');

const bundle = process.argv[2];
if (!bundle) {
  console.error('Usage: generate-content-filter-fixtures.cjs <bundled content-filter.cjs>');
  process.exit(1);
}
const filter = require(path.resolve(bundle));

const testSource = fs.readFileSync(path.join(__dirname, '../../../src/lib/content-filter.test.ts'), 'utf8');
const literals = new Set();
for (const match of testSource.matchAll(/'((?:[^'\\]|\\.){1,160})'|`([^`$]{1,160})`/g)) {
  const raw = match[1] ?? match[2];
  try {
    literals.add(JSON.parse(`"${raw.replace(/\\'/g, "'").replace(/"/g, '\\"')}"`));
  } catch {
    literals.add(raw);
  }
}

const edgeCases = [
  '',
  'is flushing',
  'is taking a shit',
  'is damn tired',
  'is damned if they know',
  'is in class',
  'passing time',
  'brushing up on a skill',
  'fuuuuck this',
  'FUCK',
  'f u c k',
  'f.u.c.k',
  'n i g g e r',
  'f.a.g',
  'f​a​g',
  'sh1t happens',
  '$h!t',
  'ⓕⓤⓒⓚ',
  '🅵🆄🅲🅺',
  'ｆｕｃｋ',
  'fück',
  '🚽 fuck 🚽',
  '💩💩💩 fuck',
  '😮‍💨 damn 😮‍💨',
  'is reading Dickinson',
  'cockpit and cockroach',
  'the scunthorpe problem',
  'is in Scunthorpe',
  'a raccoon in a cocoon',
  'despicable',
  'kung fu panda',
  'pen is mightier',
  'is at the bass concert',
  'assessing the assets',
  'class assignment',
  'join discord.gg/abc',
  'join discord . gg/abc',
  't.me/somebody',
  'bit.ly/xyz',
  'make easy money fast',
  'earn cash online',
  'get rich quick',
  'free bitcoin',
  'crypto giveaway',
  'click here',
  'viagra',
  'bitcoin is up today',
  'a pyramid scheme',
  'ponzi',
  'shitake mushrooms',
  'shiitake mushrooms',
  'cumin and coriander',
  'is a wanker',
  'twat',
  'tits',
  'title of the book',
  'analysis paralysis',
  'canal boat',
  'is so retarded',
  'go to hell',
  'bollocks to that',
  'buggering about',
  'tranny',
  'trannie',
  'god damn it',
  'goddamn',
  'whore',
  "who're you",
  'sex',
  'essex and sussex',
  'is horny',
  'porn',
  'p0rn',
  'pr0n',
  'piss off',
  'a turd',
  'turducken',
  'at the anus',
  'uranus',
  'tetanus shot',
  'kaffir lime',
  'kafir',
  'zipperhead',
  'a b c d e',
  'i am a b',
  'x y z fuck',
  'f-u-c-k',
  'F*U*C*K',
  'fuck fuck fuck',
  'fück',
  'nigga',
  'snigger',
  'Montenegro',
  'negro',
  'chin kung',
  'chink',
  'is \u{1F3F3}\u{FE0F}\u{200D}\u{26A7}\u{FE0F} and proud',
  'line one\nfuck line two',
  'tab\tfuck',
  'café damn',
];

const inputs = new Set([...literals, ...edgeCases]);
for (const literal of literals) {
  if (literal.length < 40) inputs.add(`is ${literal} today`);
}

const cases = [...inputs].map((text) => {
  const verdict = filter.evaluateContent(text);
  return {
    text,
    action: verdict.action,
    matches: verdict.matches.map((m) => ({
      term: m.term,
      severity: m.severity,
      startIndex: m.startIndex,
      endIndex: m.endIndex,
      matchLength: m.matchLength,
    })),
    sanitized: filter.sanitizeText(text),
    moderated: filter.moderateText(text),
    postingRejection: filter.postingRejection(text),
  };
});

const target = path.join(__dirname, '../Tests/FlushesKitTests/Fixtures/content-filter.json');
fs.writeFileSync(target, `${JSON.stringify({ generatedFrom: 'src/lib/content-filter.ts', cases }, null, 1)}\n`);
console.log(`Wrote ${cases.length} cases to ${path.relative(process.cwd(), target)}`);
