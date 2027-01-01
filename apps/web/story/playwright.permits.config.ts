import { defineConfig } from '@playwright/test';
import story from './playwright.config.js';

/** The walk of permits to work, against a stack started by `scripts/story/run.py up`. */
export default defineConfig(story, { testMatch: 'permits-api.spec.ts', timeout: 10 * 60_000 });
