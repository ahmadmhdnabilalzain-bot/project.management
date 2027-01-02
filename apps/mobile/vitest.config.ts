import { defineConfig } from 'vitest/config';

// The core is plain TypeScript; the screens are walked in the web build.
export default defineConfig({ test: { include: ['src/**/*.test.ts'], environment: 'node' } });
