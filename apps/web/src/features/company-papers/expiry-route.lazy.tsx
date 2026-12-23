import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { companyPapersStrings } from './namespace';
import { EXPIRY_PATH } from './paths';
import { ExpiryPage } from './expiry-page';

export const lazyRoute = createLazyRoute(EXPIRY_PATH)({
  component: withNamespace('company-papers', companyPapersStrings, ExpiryPage),
});
