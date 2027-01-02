import { defineConfig } from '@playwright/test';
import story from './playwright.config';

/**
 * The stories on an installation that the tester of `main` set up (`scripts/proof/run.py`). The
 * project and the sign-in names come from the environment (see `acts.ts`).
 */
export default defineConfig(story, { testMatch: ['rfi-story.spec.ts', 'submittal-story.spec.ts'] });
