import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { securityStrings } from './namespace';
import { InsurancePage } from './register-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/insurance')({
  component: withNamespace('securities', securityStrings, InsurancePage),
});
