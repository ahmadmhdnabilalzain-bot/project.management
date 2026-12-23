import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { companyPapersStrings } from './namespace';
import { PAPERS_PATH } from './paths';
import { PapersPage } from './papers-page';

export const lazyRoute = createLazyRoute(PAPERS_PATH)({
  component: withNamespace('company-papers', companyPapersStrings, PapersPage),
});
