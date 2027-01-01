import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from '../document-control/namespace';
import { ListsPage } from './lists-page';

export const lazyRoute = createLazyRoute(
  '/projects/$projectId/document-control/distribution-lists',
)({
  component: withNamespace('document-control', documentControlStrings, ListsPage),
});
