import {
  ALL_ROUTES,
  getSiteSettingsRoute,
  getEditableSiteSettingsRoute,
  listWeatherRoute,
  listWeatherEntriesRoute,
  putWeatherEntryRoute,
  addAgendaItemRoute,
  cancelMeetingRoute,
  closeMeetingRoute,
  createMeetingSeriesRoute,
  getMeetingRoute,
  meetingInvitationRoute,
  myMeetingsRoute,
  issueAgendaRoute,
  listMeetingsRoute,
  openMeetingRoute,
  recordAttendanceRoute,
  rescheduleMeetingRoute,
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
  listAttachmentsRoute,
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
  acknowledgeBlockerRoute,
  resolveBlockerRoute,
  confirmBlockerRoute,
  reopenBlockerRoute,
  escalateBlockerRoute,
} from './modules/blockers/blocker.contract.js';

import {
  listNotificationsRoute,
  markAllReadRoute,
  markReadRoute,
  unreadCountRoute,
} from './modules/platform/notifications/http/notification.contract.js';

import {
  addPersonRoute,
  changePersonRoute,
  endPersonRoute,
  listPeopleRoute,
  listTradesRoute,
} from './modules/roster/roster.contract.js';
import { headcountRoute } from './modules/attendance-headcount/headcount.contract.js';
import {
  getStageRoute,
  markEarlyWorksRoute,
  openStageRoute,
} from './platform/project-stages/project-stage.contract.js';

/**
 * The routes that name no project and act for the chosen company (`@CompanyRoute`), one by one.
 * `route-authorisation.test.ts` compares this list with the controllers, both ways.
 */
export const COMPANY_ROUTES: readonly RouteContract[] = [];

/**
 * Every route the API serves, for the OpenAPI document. `api-routes.test.ts` compares this list
 * with the routes the controllers register, both ways, so a new route cannot go undescribed.
 */
export const API_ROUTES: readonly RouteContract[] = [
  ...ALL_ROUTES,
  createAttachmentRoute,
  listAttachmentsRoute,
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
  addAgendaItemRoute,
  cancelMeetingRoute,
  closeMeetingRoute,
  createMeetingSeriesRoute,
  getMeetingRoute,
  meetingInvitationRoute,
  myMeetingsRoute,
  issueAgendaRoute,
  listMeetingsRoute,
  openMeetingRoute,
  recordAttendanceRoute,
  rescheduleMeetingRoute,
  listBlockersRoute,
  getBlockerRoute,
  raiseBlockerRoute,
  acknowledgeBlockerRoute,
  resolveBlockerRoute,
  confirmBlockerRoute,
  reopenBlockerRoute,
  escalateBlockerRoute,
  listNotificationsRoute,
  unreadCountRoute,
  markReadRoute,
  markAllReadRoute,
  listPeopleRoute,
  addPersonRoute,
  changePersonRoute,
  endPersonRoute,
  listTradesRoute,
  headcountRoute,
  recordProgressEntryRoute,
  verifyProgressEntryRoute,
  getStageRoute,
  openStageRoute,
  markEarlyWorksRoute,
];
