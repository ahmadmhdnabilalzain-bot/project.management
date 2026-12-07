import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/index.ts'],
      thresholds: {
        // Standards §6: 80% on domain layers. This package decides every progress figure
        // shown to a client and certified by a consultant, so it is held to a higher bar.
        lines: 95,
        branches: 90,
        functions: 95,
      },
    },
  },
});
