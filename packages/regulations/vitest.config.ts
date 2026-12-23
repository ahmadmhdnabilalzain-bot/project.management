import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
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
