import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from '../document-control/namespace';
import { RequiredPage } from './required-page';

export const lazyRoute = createLazyRoute(
  '/projects/$projectId/document-control/required-submittals',
)({
  component: withNamespace('document-control', documentControlStrings, RequiredPage),
});
