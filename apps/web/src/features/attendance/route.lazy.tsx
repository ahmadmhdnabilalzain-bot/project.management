import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { TodayPage } from './today-page';
import { attendanceStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/attendance')({
  component: withNamespace('attendance', attendanceStrings, TodayPage),
});
