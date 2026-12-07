import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/index.ts'],
      thresholds: {
        // Standards §6: 80% on domain layers. The resolver decides which legal value
        // applies, so it is held to a higher bar (ADR-0006 follow-up, brief for @pm/rules).
        lines: 90,
        'src/registry.ts': { branches: 90, lines: 95 },
        'src/pack-set.ts': { branches: 90 },
      },
    },
  },
});
