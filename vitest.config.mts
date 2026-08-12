import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Vitest's view of the project, which is not Next's.
 *
 * Next compiles the app and never reads this file; it exists because the test
 * runner has to resolve two things the framework otherwise handles silently.
 *
 * The JSX runtime. `tsconfig.json` said `jsx: "preserve"` when this was written
 * — correct for Next 14, which did its own transform, and unparseable for
 * anything importing a `.tsx` file directly. Next 16 sets `jsx: "react-jsx"`
 * itself, so this is now belt and braces rather than load-bearing; it is kept
 * because the runner should not depend on Next rewriting a file it owns.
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
