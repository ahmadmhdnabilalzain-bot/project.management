import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { blockerStrings } from './namespace';
import { NewBlockerPage } from './new-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/blockers/new')({
  component: withNamespace('blockers', blockerStrings, NewBlockerPage),
});
