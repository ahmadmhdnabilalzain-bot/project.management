import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { setupStrings } from './namespace';
import { ParticipantPage } from './participant-page';

export const lazyRoute = createLazyRoute('/set-up/projects/$projectId/companies/$participantId')({
  component: withNamespace('setup', setupStrings, ParticipantPage),
});
