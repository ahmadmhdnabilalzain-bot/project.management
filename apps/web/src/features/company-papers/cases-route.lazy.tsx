import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { CasesPage } from './cases-page';
import { companyPapersStrings } from './namespace';
import { CASES_PATH } from './paths';

export const lazyRoute = createLazyRoute(CASES_PATH)({
  component: withNamespace('company-papers', companyPapersStrings, CasesPage),
});
