import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { blockerStrings } from './namespace';
import { EditBlockerPage } from './edit-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/blockers/$blockerId/edit')({
  component: withNamespace('blockers', blockerStrings, EditBlockerPage),
});
