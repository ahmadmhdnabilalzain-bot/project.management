import { ALL_ROUTES, type RouteContract } from '@pm/contracts';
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
  createDrawingRoute,
  createRevisionRoute,
  getDrawingRoute,
  listDrawingsRoute,
  publishRevisionRoute,
  shareRevisionRoute,
  withdrawRevisionRoute,
  withdrawToWipRoute,
} from './modules/document-control/register/drawing.contract.js';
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
  createDrawingRoute,
  listDrawingsRoute,
  getDrawingRoute,
  createRevisionRoute,
  shareRevisionRoute,
  withdrawToWipRoute,
  publishRevisionRoute,
  withdrawRevisionRoute,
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
];
