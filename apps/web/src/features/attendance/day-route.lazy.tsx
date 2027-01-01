import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { holderOnly } from './holder-only';
import { DayPage } from './day-page';
import { attendanceStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/attendance/day')({
  component: withNamespace('attendance', attendanceStrings, holderOnly(DayPage)),
});
