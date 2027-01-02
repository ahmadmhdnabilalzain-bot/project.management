import { defineConfig } from '@playwright/test';
import story from './playwright.config';

/** Reads the first story's record back, on a stack that already holds it. */
export default defineConfig(story, { testMatch: 'after-upgrade.spec.ts' });
