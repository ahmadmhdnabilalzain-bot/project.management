import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { termStrings } from './namespace';
import { NoticesPage } from './notices-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/notices')({
  component: withNamespace('commercial-terms', termStrings, NoticesPage),
});
