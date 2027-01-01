import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { riskStrings } from './namespace';
import { RegisterPage } from './register-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/risks')({
  component: withNamespace('risks', riskStrings, RegisterPage),
});
