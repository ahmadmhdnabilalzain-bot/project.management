import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

/**
 * The walks of search on the story stack (docs/runbooks/story-stack.md): after
 * `scripts/story/run.py up`, run Playwright with this file and STORY_USER_PASSWORD of the run.
 */
export default defineConfig({ ...base, testMatch: ['search.spec.ts', 'search-records.spec.ts'] });
