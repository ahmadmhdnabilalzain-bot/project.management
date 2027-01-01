import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from '../document-control/namespace';
import { RecordPage } from './record-page';

export const lazyRoute = createLazyRoute(
  '/projects/$projectId/document-control/correspondence/$correspondenceId',
)({
  component: withNamespace('document-control', documentControlStrings, RecordPage),
});
