/**
 * ESLint config, flat format.
 *
 * Before any of this existed, package.json declared `"lint": "next lint"` while
 * eslint itself was not installed and no config file was present anywhere in
 * the repo — so the script dropped into Next's interactive setup wizard rather
 * than linting anything. Nothing mechanical had ever checked this codebase;
 * `next build` on Vercel was the only gate. That is the direct cause of several
 * findings in AUDIT.md: four unimported files totalling ~1,660 lines, a literal
 * `if (false)` block, unused module-level constants, and a handful of dead
 * locals.
 *
 * Flat rather than `.eslintrc.js` because Next 16 removed the `next lint`
 * command and `@next/eslint-plugin-next` now ships flat config by default;
 * ESLint 10 drops legacy config support entirely. `eslint-config-next`'s two
 * entry points already export flat arrays, so this needs no `FlatCompat` shim —
 * the upgrade codemod generated one, and it is not necessary.
 *
 * `.mjs` because package.json has no `"type": "module"`, so a bare `.js` config
 * would be parsed as CommonJS and `import` would throw.
 *
 * ESLint is held at 9. `eslint-config-next` accepts `>=9.0.0`, but the
 * `eslint-plugin-react` it bundles declares `^9.7` and calls an API ESLint 10
 * removed — `contextOrFilename.getFilename` — so every file with a component in
 * it throws while the `react/display-name` rule loads. The upgrade codemod
 * installs 10 regardless. Revisit when that plugin ships ESLint 10 support.
 */

import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import nextTypeScript from 'eslint-config-next/typescript';

export default [
  {
    // `next lint` only ever walked app/, pages/, components/, lib/ and src/.
    // `eslint .` walks everything, which pulled in `.og-samples/` — a scratch
    // renderer for the OG cards that is not part of the build.
    ignores: [
      '.next/**',
      'out/**',
      'build/**',
      'next-env.d.ts',
      'scripts/**',
      '.og-samples/**',
      // Static assets, and a service worker written against the browser's own
      // globals rather than this project's build. It carries its own blanket
      // disable, which `eslint .` then reported as unused and --fix removed.
      'public/**',
    ],
  },
  ...nextCoreWebVitals,
  ...nextTypeScript,
  {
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

      /*
       * The three React Compiler rules, demoted to warnings on the same terms.
       *
       * They arrived with Next 16's config and flag 53 places at once: writes
       * to a ref during render, setState inside an effect, mutation of a value
       * the compiler wants to treat as frozen. None of them is a bug today —
       * the app does not run the compiler — but every one is a thing that would
       * become a bug if `reactCompiler` were ever switched on, and several are
       * deliberate. The dial writes ~190 inline styles a frame straight to the
       * DOM precisely to keep them out of React, and the sheet's exit animation
       * needs a setState the moment `isOpen` flips.
       *
       * Fixing 53 call sites is not part of a version upgrade. Warnings keep
       * them counted and visible, which is what the `any` rule above has done
       * since it was written; TODO.md carries the follow-up.
       */
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/immutability': 'warn',
    },
  },
];
