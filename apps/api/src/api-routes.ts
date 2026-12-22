import {
  addContractPartyRoute,
  createContractRoute,
  getContractAuthorityRoute,
  getContractRoute,
  getContractValueRoute,
  listContractPartiesRoute,
  listContractsRoute,
  putContractAuthorityRoute,
  putContractValueRoute,
  removeContractPartyRoute,
  updateContractRoute,
  ALL_ROUTES,
  getSiteSettingsRoute,
  getEditableSiteSettingsRoute,
  listWeatherRoute,
  listWeatherEntriesRoute,
  putWeatherEntryRoute,
  updateSiteSettingsRoute,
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
  getBlockerRoute,
  listBlockersRoute,
  raiseBlockerRoute,
} from './modules/blockers/blocker.contract.js';

import {
  listNotificationsRoute,
  markAllReadRoute,
  markReadRoute,
  unreadCountRoute,
} from './modules/platform/notifications/http/notification.contract.js';

import {
  getStageRoute,
  markEarlyWorksRoute,
  openStageRoute,
} from './platform/project-stages/project-stage.contract.js';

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
  getSiteSettingsRoute,
  getEditableSiteSettingsRoute,
  updateSiteSettingsRoute,
  listWeatherRoute,
  listWeatherEntriesRoute,
  putWeatherEntryRoute,
  listBlockersRoute,
  getBlockerRoute,
  raiseBlockerRoute,
  listNotificationsRoute,
  unreadCountRoute,
  markReadRoute,
  markAllReadRoute,
  recordProgressEntryRoute,
  verifyProgressEntryRoute,
  getStageRoute,
  openStageRoute,
  markEarlyWorksRoute,
  listContractsRoute,
  getContractRoute,
  listContractPartiesRoute,
  createContractRoute,
  updateContractRoute,
  addContractPartyRoute,
  removeContractPartyRoute,
  getContractValueRoute,
  putContractValueRoute,
  getContractAuthorityRoute,
  putContractAuthorityRoute,
];
