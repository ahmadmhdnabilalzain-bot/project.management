import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { CompanyPage } from './company-page';
import { setupStrings } from './namespace';

export const lazyRoute = createLazyRoute('/set-up/companies/$companyId')({
  component: withNamespace('setup', setupStrings, CompanyPage),
});
