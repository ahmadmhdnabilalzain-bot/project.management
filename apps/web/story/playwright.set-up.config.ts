import { defineConfig } from '@playwright/test';
import story from './playwright.config';

/** Setting an installation up, on the story stack started empty. */
export default defineConfig(story, { testMatch: 'set-up-story.spec.ts' });
