import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { IssuedMinutesPage } from './issued-page';
import { meetingStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/minutes/$minutesId')({
  component: withNamespace('meetings', meetingStrings, IssuedMinutesPage),
});
