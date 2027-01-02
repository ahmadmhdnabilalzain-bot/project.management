import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from '../document-control/namespace';
import { SchedulePage } from './schedule-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/document-control/submission-plan')({
  component: withNamespace('document-control', documentControlStrings, SchedulePage),
});
