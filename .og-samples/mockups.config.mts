import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

const projectRoot = resolve(import.meta.dirname, '..');

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  resolve: { alias: { '@': resolve(projectRoot, 'src') } },
  test: {
    root: projectRoot,
    include: ['.og-samples/mockups.tsx'],
    environment: 'node',
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
