import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { securityStrings } from './namespace';
import { BondsPage } from './register-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/bonds')({
  component: withNamespace('securities', securityStrings, BondsPage),
});
