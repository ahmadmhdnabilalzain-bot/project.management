import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { CompaniesPage } from './companies-page';
import { setupStrings } from './namespace';

export const lazyRoute = createLazyRoute('/set-up/companies')({
  component: withNamespace('setup', setupStrings, CompaniesPage),
});
