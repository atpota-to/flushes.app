/**
 * ESLint config.
 *
 * Before this existed, package.json declared `"lint": "next lint"` while
 * eslint itself was not installed and no config file was present anywhere in
 * the repo — so the script dropped into Next's interactive setup wizard rather
 * than linting anything. Nothing mechanical had ever checked this codebase;
 * `next build` on Vercel was the only gate. That is the direct cause of
 * several findings in AUDIT.md: four unimported files totalling ~1,660 lines,
 * a literal `if (false)` block, unused module-level constants, and a handful
 * of dead locals.
 *
 * Using .eslintrc.js rather than .json purely so this can be written down.
 */
module.exports = {
  extends: ['next/core-web-vitals', 'next/typescript'],
  ignorePatterns: ['.next/', 'out/', 'build/', 'next-env.d.ts'],
  rules: {
    // The rule that would have caught the dead auth path.
    '@typescript-eslint/no-unused-vars': [
      'error',
      { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
    ],
    // The rule that would have caught `if (false) { ... }` in the feed route.
    'no-constant-condition': 'error',
    // ~50 `any` annotations predate this config, mostly in catch clauses and
    // Supabase row mapping. A warning keeps them visible and counted without
    // blocking CI while they get typed out; see TODO.md.
    '@typescript-eslint/no-explicit-any': 'warn',
  },
  overrides: [
    {
      files: ['scripts/**/*.mjs'],
      env: { node: true },
      parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
    },
  ],
};
