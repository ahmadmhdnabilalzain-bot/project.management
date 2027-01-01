import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { progressStrings } from './namespace';
import { ProgressPage } from './progress-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/progress')({
  component: withNamespace('progress', progressStrings, ProgressPage),
});
