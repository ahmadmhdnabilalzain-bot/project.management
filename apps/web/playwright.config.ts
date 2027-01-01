import { defineConfig, devices } from '@playwright/test';

const isCi = Boolean(process.env['CI']);

/**
 * End-to-end suite: the real app in a real browser, over a fake API at the network edge
 * (`e2e/support.ts`), so it needs no other service.
 *
 *   pnpm --filter @pm/web e2e
 *
 * No retries, anywhere: a failing test fails the run, so a flaky test is fixed
 * instead of hidden. CI differences: an HTML report and screenshots on failure.
 *
 * A run starts its own dev server, so that it never tests another checkout's. To reuse the one
 * you already have running, say so: `E2E_REUSE_SERVER=1`.
 */
export default defineConfig({
  testDir: './e2e',
  // One test at a time, except the sweep of window sizes, which runs in shards after the rest.
  workers: 4,
  retries: 0,
  reporter: isCi ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: 'http://127.0.0.1:5173',
    // Traces cost CPU; re-run a failing test with `--trace on` to debug it.
    trace: 'off',
    screenshot: isCi ? 'only-on-failure' : 'off',
    ...devices['Desktop Chrome'],
  },
  projects: [
    { name: 'app', testIgnore: /sheet-scrollbar|demo-screens/, fullyParallel: false, workers: 1 },
    // Against the demo server, beside `app`: its walks over every page would double the wait.
    { name: 'demo', testMatch: /demo-screens/, fullyParallel: false, workers: 1 },
    { name: 'sizes', testMatch: /sheet-scrollbar/, fullyParallel: true, dependencies: ['app'] },
  ],
  webServer: [
    {
      command: 'pnpm dev',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: !isCi && process.env['E2E_REUSE_SERVER'] === '1',
      timeout: 60_000,
    },
    // The showcase is in the demo build only (e2e/demo-screens.spec.ts).
    {
      // Its own cache: two servers must not rewrite each other's pre-bundled dependencies.
      command: 'pnpm exec vite --port 5174 --bypass-lock',
      env: { VITE_DEPLOYMENT_PROFILE: 'demo', VITE_CACHE_DIR: 'node_modules/.vite-demo' },
      url: 'http://127.0.0.1:5174',
      reuseExistingServer: !isCi && process.env['E2E_REUSE_SERVER'] === '1',
      timeout: 60_000,
    },
  ],
});
