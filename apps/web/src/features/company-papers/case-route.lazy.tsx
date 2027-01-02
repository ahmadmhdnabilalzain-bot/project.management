import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { CasePage } from './case-page';
import { companyPapersStrings } from './namespace';
import { CASE_PATH } from './paths';

export const lazyRoute = createLazyRoute(CASE_PATH)({
  component: withNamespace('company-papers', companyPapersStrings, CasePage),
});
