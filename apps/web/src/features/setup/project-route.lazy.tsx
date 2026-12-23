import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { setupStrings } from './namespace';
import { ProjectPage } from './project-page';

export const lazyRoute = createLazyRoute('/set-up/projects/$projectId')({
  component: withNamespace('setup', setupStrings, ProjectPage),
});
