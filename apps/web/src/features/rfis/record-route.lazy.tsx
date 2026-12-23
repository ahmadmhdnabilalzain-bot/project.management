import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from '../document-control/namespace';
import { RfiPage } from './rfi-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/document-control/rfis/$rfiId')({
  component: withNamespace('document-control', documentControlStrings, RfiPage),
});
