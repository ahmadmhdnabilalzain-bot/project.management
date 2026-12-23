import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from '../document-control/namespace';
import { SubmittalPage } from './submittal-page';

export const lazyRoute = createLazyRoute(
  '/projects/$projectId/document-control/submittals/$submittalId',
)({
  component: withNamespace('document-control', documentControlStrings, SubmittalPage),
});
