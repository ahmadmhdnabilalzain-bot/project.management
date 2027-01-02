import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { holderOnly } from './holder-only';
import { attendanceStrings } from './namespace';
import { ATTENDANCE_PERMISSIONS } from './permissions';
import { ReviewPage } from './review-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/attendance/review')({
  component: withNamespace(
    'attendance',
    attendanceStrings,
    holderOnly(ReviewPage, ATTENDANCE_PERMISSIONS.review),
  ),
});
