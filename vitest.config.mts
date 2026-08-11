import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Vitest's view of the project, which is not Next's.
 *
 * Next compiles the app and never reads this file; it exists because the test
 * runner has to resolve two things the framework otherwise handles silently.
 *
 * The JSX runtime, because `tsconfig.json` sets `jsx: "preserve"` — correct for
 * Next, which does its own transform, and unparseable for anything that imports
 * a `.tsx` file directly. Until a component was tested, nothing did.
 *
 * `.mts` so it is loaded as ESM; as `.ts` under a CommonJS package.json Vite
 * warns that its native config loader cannot read the import syntax.
 *
 * The `@/` alias mirrors `paths` in tsconfig. Every test until now imported by
 * relative path and never needed it; a component pulling in `@/lib/...` does.
 */
export default defineConfig({
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
});
