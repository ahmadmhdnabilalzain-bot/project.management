import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { formStrings } from './namespace';
import { NewFormPage } from './new-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/forms/new')({
  component: withNamespace('forms', formStrings, NewFormPage),
});
