import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(
  viteConfig({ command: 'serve', mode: 'test' }),
  defineConfig({
    test: {
      environment: 'jsdom',
      include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.mjs', 'vite-plugins/**/*.test.ts'],
      setupFiles: ['src/test/setup.ts'],
      css: false,
      restoreMocks: true,
    },
  }),
);
