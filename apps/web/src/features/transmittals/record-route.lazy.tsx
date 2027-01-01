import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from '../document-control/namespace';
import { TransmittalPage } from './transmittal-page';

export const lazyRoute = createLazyRoute(
  '/projects/$projectId/document-control/transmittals/$transmittalId',
)({
  component: withNamespace('document-control', documentControlStrings, TransmittalPage),
});
