import { ALL_ROUTES, type RouteContract } from '@pm/contracts';
import {
  completeAttachmentRoute,
  createAttachmentRoute,
  downloadAttachmentRoute,
  getAttachmentRoute,
  markAttachmentCleanRoute,
} from './modules/attachments/attachment.contract.js';
import {
  approveDeviceRoute,
  enrolDeviceRoute,
  getDeviceRoute,
  ingestRoute,
  listDevicesRoute,
  quarantineIngestRoute,
  revokeDeviceRoute,
  suspendDeviceRoute,
} from './modules/attendance-devices/attendance-device.contract.js';
import {
  createDefinitionRoute,
  getDefinitionRoute,
  getDraftRoute,
  lintDraftRoute,
  listDefinitionsRoute,
  publishDraftRoute,
  saveDraftRoute,
} from './modules/forms/form-definition.contract.js';
import {
  getVersionRoute,
  retireVersionRoute,
  revokeVersionRoute,
} from './modules/forms/form-version.contract.js';
import { listProjectFormsRoute } from './modules/forms/project-form.contract.js';

import {
  listNotificationsRoute,
  markAllReadRoute,
  markReadRoute,
  unreadCountRoute,
} from './modules/platform/notifications/http/notification.contract.js';

/**
 * Every route the API serves, for the OpenAPI document. `api-routes.test.ts` compares this list
 * with the routes the controllers register, both ways, so a new route cannot go undescribed.
 */
export const API_ROUTES: readonly RouteContract[] = [
  ...ALL_ROUTES,
  createAttachmentRoute,
  completeAttachmentRoute,
  getAttachmentRoute,
  downloadAttachmentRoute,
  markAttachmentCleanRoute,
  enrolDeviceRoute,
  listDevicesRoute,
  getDeviceRoute,
  approveDeviceRoute,
  suspendDeviceRoute,
  revokeDeviceRoute,
  ingestRoute,
  quarantineIngestRoute,
  listNotificationsRoute,
  unreadCountRoute,
  markReadRoute,
  markAllReadRoute,
  listDefinitionsRoute,
  createDefinitionRoute,
  getDefinitionRoute,
  getDraftRoute,
  saveDraftRoute,
  lintDraftRoute,
  publishDraftRoute,
  getVersionRoute,
  retireVersionRoute,
  revokeVersionRoute,
  listProjectFormsRoute,
  listNotificationsRoute,
  unreadCountRoute,
  markReadRoute,
  markAllReadRoute,
];
