import { defineConfig, devices } from '@playwright/test';

const isCi = Boolean(process.env['CI']);

/**
 * End-to-end suite against the real dev stack (Keycloak on 127.0.0.1:8080).
 * Runs locally and in CI (`.github/workflows/web-e2e.yml`, job `web-e2e`).
 *
 *   docker compose -f infra/docker/docker-compose.yml up -d --wait keycloak
 *   pnpm --filter @pm/web e2e
 *
 * No retries, anywhere: a failing test fails the run, so a flaky test is fixed
 * instead of hidden. CI differences: an HTML report, screenshots on failure, and a
 * fresh dev server instead of reusing one that is already running.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: isCi ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: 'http://127.0.0.1:5173',
    // Traces cost CPU; re-run a failing test with `--trace on` to debug it.
    trace: 'off',
    screenshot: isCi ? 'only-on-failure' : 'off',
    ...devices['Desktop Chrome'],
  },
  webServer: {
    command: 'pnpm dev',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: !isCi,
    timeout: 60_000,
  },
});
