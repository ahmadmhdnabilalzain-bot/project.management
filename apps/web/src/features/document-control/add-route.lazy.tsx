import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from './namespace';
import { AddDrawingsPage } from './add-drawings-page';

/** Loaded on demand, with the words of the register. */
export const lazyRoute = createLazyRoute('/projects/$projectId/document-control/add')({
  component: withNamespace('document-control', documentControlStrings, AddDrawingsPage),
});
