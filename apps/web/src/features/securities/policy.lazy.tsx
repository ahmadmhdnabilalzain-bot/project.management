import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { securityStrings } from './namespace';
import { PolicyPage } from './record-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/insurance/$policyId')({
  component: withNamespace('securities', securityStrings, PolicyPage),
});
