import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { ActionPage } from './action-page';
import { meetingStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/meeting-actions/$actionId')({
  component: withNamespace('meetings', meetingStrings, ActionPage),
});
