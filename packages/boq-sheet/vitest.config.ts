import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/index.ts', 'src/test-workbook.ts'],
      // Standards §6. This package decides every quantity and every fils of a bill.
      thresholds: { lines: 95, branches: 90, functions: 95 },
    },
  },
});
