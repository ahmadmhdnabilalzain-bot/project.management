import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { MinutesPage } from './minutes-page';
import { meetingStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/meetings/$meetingId/minutes')({
  component: withNamespace('meetings', meetingStrings, MinutesPage),
});
