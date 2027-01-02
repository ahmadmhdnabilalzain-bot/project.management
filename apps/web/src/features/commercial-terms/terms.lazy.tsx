import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { termStrings } from './namespace';
import { TermsPage } from './terms-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/contracts/$contractId/terms')({
  component: withNamespace('commercial-terms', termStrings, TermsPage),
});
