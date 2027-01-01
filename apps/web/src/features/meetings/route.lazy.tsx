import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { MeetingsPage } from './meetings-page';
import { meetingStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/meetings')({
  component: withNamespace('meetings', meetingStrings, MeetingsPage),
});
