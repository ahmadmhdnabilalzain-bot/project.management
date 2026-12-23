import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { ActionsPage } from './actions-page';
import { meetingStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/meeting-actions')({
  component: withNamespace('meetings', meetingStrings, ActionsPage),
});
