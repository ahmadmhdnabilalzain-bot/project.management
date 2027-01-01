import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { securityStrings } from './namespace';
import { BondPage } from './record-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/bonds/$bondId')({
  component: withNamespace('securities', securityStrings, BondPage),
});
