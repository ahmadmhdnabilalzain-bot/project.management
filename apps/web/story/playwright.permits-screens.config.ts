import { defineConfig } from '@playwright/test';
import story from './playwright.config.js';

/** The walk of the permit screens, against a stack started by `scripts/story/run.py up`. */
export default defineConfig(story, {
  testMatch: 'permits-screens.spec.ts',
  timeout: 10 * 60_000,
});
