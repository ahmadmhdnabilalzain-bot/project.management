import { defineConfig } from '@playwright/test';
import story from './playwright.config.js';

/** The walk of incidents, against a stack started by `scripts/story/run.py up`. */
export default defineConfig(story, { testMatch: 'incidents-api.spec.ts', timeout: 5 * 60_000 });
