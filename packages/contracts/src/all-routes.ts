// A file of its own: the list names every route, and a screen that imports one route from a file
// holding this list would carry them all on its first load.
import { ATTACHMENT_ROUTES } from './attachments/index.js';
import { AUTH_ROUTES } from './auth/index.js';
import { ASSISTANT_ROUTES } from './assistant/index.js';
import { BLOCKER_ROUTES } from './blockers/index.js';
import { HINT_RUN_ROUTES, HINT_SETTINGS_ROUTES } from './hints/index.js';
import type { RouteContract } from './route-contract.js';
import { SEARCH_ROUTES } from './search/index.js';
import {
  disabledModulesRoute,
  healthDetailsRoute,
  livenessRoute,
  openApiRoute,
  readinessRoute,
} from './routes.js';
import { SIGNATURE_ROUTES } from './signatures/signing.js';
import { WORKFLOW_ROUTES } from './workflow/decision.js';

/**
 * The routes whose contracts live in this package. A module that keeps its contracts in the API
 * adds them to `apps/api/src/api-routes.ts`, which builds the published document.
 */
export const ALL_ROUTES: readonly RouteContract[] = [
  livenessRoute,
  readinessRoute,
  healthDetailsRoute,
  openApiRoute,
  disabledModulesRoute,
  ...AUTH_ROUTES,
  ...SIGNATURE_ROUTES,
  ...WORKFLOW_ROUTES,
  ...ASSISTANT_ROUTES,
  ...HINT_SETTINGS_ROUTES,
  ...HINT_RUN_ROUTES,
  ...ATTACHMENT_ROUTES,
  ...BLOCKER_ROUTES,
  ...SEARCH_ROUTES,
];
