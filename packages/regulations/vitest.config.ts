import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Checks over many generated cases, measured for coverage, on a busy machine of GitHub. The
    // same limit as the API.
    testTimeout: 30_000,
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts', 'src/build-corpus.ts', 'src/load.ts'],
      // The checker decides what may be said about a rule: it is held to the higher bar.
      thresholds: { lines: 90, 'src/check.ts': { branches: 90, lines: 95 } },
    },
  },
});
