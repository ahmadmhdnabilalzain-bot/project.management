// A file of its own: the list names every route, and a screen that imports one route from a file
// holding this list would carry them all on its first load.
import {
  ATTENDANCE_DEVICE_ROUTES,
  ATTENDANCE_EVENT_ROUTES,
  ATTENDANCE_READ_ROUTES,
} from './attendance/index.js';
import { ATTACHMENT_ROUTES } from './attachments/index.js';
import { AUTH_ROUTES } from './auth/index.js';
import { ASSISTANT_CHAT_ROUTES, ASSISTANT_ROUTES } from './assistant/index.js';
import { BLOCKER_ROUTES } from './blockers/index.js';
import { EXPORT_ROUTES } from './documents/exports.js';
import { CHAT_ROUTES } from './chat/index.js';
import { RESPONSIBILITY_ROUTES } from './responsibility/index.js';
import type { RouteContract } from './route-contract.js';
import { SEARCH_ROUTES } from './search/index.js';
import {
  disabledModulesRoute,
  healthDetailsRoute,
  livenessRoute,
  openApiRoute,
  readinessRoute,
} from './routes.js';
import { SIGNATURE_CHECKING_ROUTES } from './signatures/checking.js';
import { SIGNATURE_ROUTES } from './signatures/signing.js';
import { STAMP_ROUTES } from './signatures/stamps.js';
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
  ...SIGNATURE_CHECKING_ROUTES,
  ...STAMP_ROUTES,
  ...WORKFLOW_ROUTES,
  ...ASSISTANT_ROUTES,
  ...ASSISTANT_CHAT_ROUTES,
  ...ATTACHMENT_ROUTES,
  ...BLOCKER_ROUTES,
  ...EXPORT_ROUTES,
  ...CHAT_ROUTES,
  ...ATTENDANCE_DEVICE_ROUTES,
  ...ATTENDANCE_EVENT_ROUTES,
  ...ATTENDANCE_READ_ROUTES,
  ...RESPONSIBILITY_ROUTES,
  ...SEARCH_ROUTES,
];
