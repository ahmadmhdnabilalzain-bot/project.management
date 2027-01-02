import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/index.ts'],
      // A reviewer reads these results against a specification, so the bar is high.
      thresholds: { lines: 95, branches: 90, functions: 95 },
    },
  },
});
