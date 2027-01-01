import { defineConfig } from '@playwright/test';
import story from './playwright.config';

/** The one-click entry of the demo, on the story stack with the demo's edges and sign-in page. */
export default defineConfig(story, { testMatch: 'demo-entry.spec.ts' });
