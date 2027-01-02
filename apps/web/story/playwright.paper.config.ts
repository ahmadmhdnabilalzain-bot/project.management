import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

/**
 * The walk of the paper check on the story stack (docs/runbooks/story-stack.md): after
 * `scripts/story/run.py up` and `install-lists --execute`, run Playwright with this file and
 * STORY_USER_PASSWORD of the run.
 */
export default defineConfig({ ...base, testMatch: 'paper-check.spec.ts' });
