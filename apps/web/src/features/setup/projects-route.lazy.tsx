import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { setupStrings } from './namespace';
import { ProjectsPage } from './projects-page';

export const lazyRoute = createLazyRoute('/set-up/projects')({
  component: withNamespace('setup', setupStrings, ProjectsPage),
});
