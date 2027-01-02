import { defineConfig, devices } from '@playwright/test';

/**
 * The story against the real product: no answer here is simulated. The stack is started first by
 * `scripts/story/run.py`, which also runs this (docs/runbooks/story-stack.md). One worker and no
 * retries: the story is one sequence of acts on one database, and a flaky step is a fault.
 */
export default defineConfig({
  testDir: '.',
  testMatch: [
    'payment-claims-story.spec.ts',
    'portals-story.spec.ts',
    'submittal-story.spec.ts',
    'attendance-presence.spec.ts',
  ],
  workers: 1,
  retries: 0,
  timeout: 4 * 60_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'https://127.0.0.1:10443',
    // The stack makes its own certificate authority for each run.
    ignoreHTTPSErrors: true,
    locale: 'en',
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  outputDir: '../../../.story/results',
});
