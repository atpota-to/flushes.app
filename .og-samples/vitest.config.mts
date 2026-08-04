import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

const projectRoot = resolve(import.meta.dirname, '..');

export default defineConfig({
  // tsconfig.json sets `jsx: preserve` for Next, which leaves the route files
  // full of raw JSX for vite's import analysis to choke on.
  oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  resolve: {
    alias: { '@': resolve(projectRoot, 'src') },
  },
  test: {
    // Deliberately not named `*.test.tsx`: the repo's own `npm test` runs vitest
    // with no config, and would collect this file and fail on the `@/` alias it
    // needs. Naming it out of the default glob keeps the two runs separate.
    root: projectRoot,
    include: ['.og-samples/render-samples.tsx'],
    environment: 'node',
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
