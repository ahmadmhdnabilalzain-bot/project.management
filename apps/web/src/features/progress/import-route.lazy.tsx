import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { ImportPage } from './import-page';
import { progressStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/progress/import')({
  component: withNamespace('progress', progressStrings, ImportPage),
});
