import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/index.ts'],
      thresholds: {
        // Standards §6 asks 80% of domain layers; this package decides what a person is paid.
        lines: 95,
        branches: 90,
        functions: 95,
      },
    },
  },
});
