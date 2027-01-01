import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { holderOnly } from './holder-only';
import { MusterPage } from './muster-page';
import { attendanceStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/attendance/muster')({
  component: withNamespace('attendance', attendanceStrings, holderOnly(MusterPage)),
});
