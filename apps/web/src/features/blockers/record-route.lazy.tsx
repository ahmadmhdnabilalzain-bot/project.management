import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { blockerStrings } from './namespace';
import { RecordPage } from './record-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/blockers/$blockerId')({
  component: withNamespace('blockers', blockerStrings, RecordPage),
});
