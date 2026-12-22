import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.ts', 'src/index.ts'],
      // These templates print what a client signs, so the bar is above the Standards §6 floor.
      thresholds: { lines: 95, branches: 90, functions: 95 },
    },
  },
});
