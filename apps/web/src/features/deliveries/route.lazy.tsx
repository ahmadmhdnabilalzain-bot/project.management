import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { deliveryStrings } from './namespace';
import { RegisterPage } from './register-page';

/** Loaded on demand: the page and its strings are their own chunk, not part of the initial bundle. */
export const lazyRoute = createLazyRoute('/projects/$projectId/deliveries')({
  component: withNamespace('deliveries', deliveryStrings, RegisterPage),
});
