import {
  approveDeviceRoute,
  enrolDeviceRoute,
  gateLocationsRoute,
  getDeviceRoute,
  listDevicesRoute,
  resumeDeviceRoute,
  revokeDeviceRoute,
  suspendDeviceRoute,
} from './devices.js';
import { cosignEntryRoute, listEventsRoute, recordEntryRoute, reviewQueueRoute } from './events.js';
import { headcountRoute } from './headcount.js';
import { absentRoute, lateRoute, manpowerRoute, musterRoute, presenceRoute } from './presence.js';

export * from './constants.js';
export * from './devices.js';
export * from './events.js';
export * from './headcount.js';
export * from './presence.js';

export const ATTENDANCE_READ_ROUTES = [
  headcountRoute,
  presenceRoute,
  musterRoute,
  lateRoute,
  absentRoute,
  manpowerRoute,
] as const;

export const ATTENDANCE_EVENT_ROUTES = [
  listEventsRoute,
  recordEntryRoute,
  cosignEntryRoute,
  reviewQueueRoute,
] as const;

export const ATTENDANCE_DEVICE_ROUTES = [
  enrolDeviceRoute,
  listDevicesRoute,
  getDeviceRoute,
  approveDeviceRoute,
  suspendDeviceRoute,
  resumeDeviceRoute,
  revokeDeviceRoute,
  gateLocationsRoute,
] as const;
