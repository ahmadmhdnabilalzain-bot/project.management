import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from '../document-control/namespace';
import { EditorPage } from './editor-page';

export const lazyRoute = createLazyRoute(
  '/projects/$projectId/document-control/requirements/drafts/$systemCode',
)({
  component: withNamespace('document-control', documentControlStrings, EditorPage),
});
