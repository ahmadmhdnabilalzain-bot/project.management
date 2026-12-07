import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end smoke against the real dev stack (Keycloak on 127.0.0.1:8080).
 * Runs locally only; CI e2e arrives with the staging environment.
 *
 *   docker compose -f infra/docker/docker-compose.yml up -d --wait keycloak
 *   pnpm --filter @pm/web e2e
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:5173',
    // Traces cost CPU; re-run a failing test with `--trace on` to debug it.
    trace: 'off',
    ...devices['Desktop Chrome'],
  },
  webServer: {
    command: 'pnpm dev',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
