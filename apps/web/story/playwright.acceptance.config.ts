import { defineConfig } from '@playwright/test';
import story from './playwright.config';

/**
 * The acceptance walk (M01-5). Three walks run first and write records through the product: the
 * contracts whose amounts are then looked for, requests for information and a draft submittal.
 */
export default defineConfig(story, {
  projects: [
    { name: 'register', testMatch: 'contract-parties.spec.ts' },
    { name: 'search', testMatch: 'search.spec.ts', dependencies: ['register'] },
    { name: 'rfi', testMatch: 'rfi-story.spec.ts', dependencies: ['search'] },
    { name: 'acceptance', testMatch: 'acceptance.spec.ts', dependencies: ['rfi'] },
  ],
});
