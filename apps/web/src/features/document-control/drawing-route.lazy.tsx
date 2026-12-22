import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { DrawingPage } from './drawing-page';
import { documentControlStrings } from './namespace';

export const lazyRoute = createLazyRoute(
  '/projects/$projectId/document-control/drawings/$drawingId',
)({
  component: withNamespace('document-control', documentControlStrings, DrawingPage),
});
