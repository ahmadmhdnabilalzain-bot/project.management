import { defineConfig } from '@playwright/test';
import story from './playwright.config';

/** The set-up of the installation under proof; `scripts/proof/run.py seed` runs it once. */
export default defineConfig(story, { testMatch: 'proof/setup.spec.ts', timeout: 5 * 60_000 });
