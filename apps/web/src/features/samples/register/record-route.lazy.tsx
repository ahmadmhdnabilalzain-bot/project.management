import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../../i18n/lazy-namespace';
import { documentControlStrings } from '../../document-control/namespace';
import { EntryPage } from './entry-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/samples/$approvedSampleId')({
  component: withNamespace('document-control', documentControlStrings, EntryPage),
});
