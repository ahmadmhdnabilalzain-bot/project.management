import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { ModelPage } from './model/model-page';
import { documentControlStrings } from './namespace';

export const lazyRoute = createLazyRoute(
  '/projects/$projectId/document-control/drawings/$drawingId/model/$revisionId',
)({
  component: withNamespace('document-control', documentControlStrings, ModelPage),
});
