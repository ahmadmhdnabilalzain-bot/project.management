import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { DevicesPage } from './devices-page';
import { holderOnly } from './holder-only';
import { attendanceStrings } from './namespace';
import { ATTENDANCE_PERMISSIONS } from './permissions';

export const lazyRoute = createLazyRoute('/projects/$projectId/attendance/devices')({
  component: withNamespace(
    'attendance',
    attendanceStrings,
    holderOnly(DevicesPage, ATTENDANCE_PERMISSIONS.devices),
  ),
});
