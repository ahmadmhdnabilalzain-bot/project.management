import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/index.ts'],
      // A wrong date here is a wrong delay figure in front of a client: above the domain floor.
      thresholds: { lines: 95, branches: 90, functions: 95 },
    },
  },
});
