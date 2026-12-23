import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { MeetingPage } from './meeting-page';
import { meetingStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/meetings/$meetingId')({
  component: withNamespace('meetings', meetingStrings, MeetingPage),
});
