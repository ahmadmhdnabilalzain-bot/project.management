import {
  ALL_ROUTES,
  recordProgressEntryRoute,
  type RouteContract,
  verifyProgressEntryRoute,
} from '@pm/contracts';
import {
  completeAttachmentRoute,
  createAttachmentRoute,
  downloadAttachmentRoute,
  getAttachmentRoute,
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
  listNotificationsRoute,
  markAllReadRoute,
  markReadRoute,
  unreadCountRoute,
} from './modules/platform/notifications/http/notification.contract.js';
import {
  createDocumentTypeRoute,
  createRequirementRoute,
  deleteRequirementRoute,
  getSettingsRoute,
  listDocumentTypesRoute,
  listRequirementsRoute,
  listStaffRolesRoute,
  patchDocumentTypeRoute,
  patchRequirementRoute,
  putSettingsRoute,
} from './modules/staff-documents/staff-documents.routes.js';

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
  listDocumentTypesRoute,
  createDocumentTypeRoute,
  patchDocumentTypeRoute,
  listStaffRolesRoute,
  listRequirementsRoute,
  createRequirementRoute,
  patchRequirementRoute,
  deleteRequirementRoute,
  getSettingsRoute,
  putSettingsRoute,
  recordProgressEntryRoute,
  verifyProgressEntryRoute,
];
