import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { actionStrings } from './namespace';
import { ActionPage } from './action-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/meeting-actions/$actionId')({
  component: withNamespace('meeting-actions', actionStrings, ActionPage),
});
