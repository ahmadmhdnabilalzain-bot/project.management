import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from '../document-control/namespace';
import { RevisionPage } from './revision-page';

export const lazyRoute = createLazyRoute(
  '/projects/$projectId/document-control/requirements/$systemId',
)({
  component: withNamespace('document-control', documentControlStrings, RevisionPage),
});
