import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(
  viteConfig({ command: 'serve', mode: 'test' }),
  defineConfig({
    test: {
      environment: 'jsdom',
      include: [
        'src/**/*.test.{ts,tsx}',
        'scripts/**/*.test.mjs',
        'vite-plugins/**/*.test.ts',
        'story/**/*.test.ts',
      ],
      setupFiles: ['src/test/setup.ts'],
      css: false,
      // Longer than one search may wait (`src/test/setup.ts`), so that it is the search that says what is missing.
      testTimeout: 20_000,
      restoreMocks: true,
    },
  }),
);
