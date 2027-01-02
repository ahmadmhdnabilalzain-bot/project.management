import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { boqStrings } from './namespace';
import { RegisterPage } from './register-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/boq')({
  component: withNamespace('boq', boqStrings, RegisterPage),
});
