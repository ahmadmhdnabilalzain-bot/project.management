import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { companyPapersStrings } from './namespace';
import { PEOPLE_PATH } from './paths';
import { PeoplePage } from './people-page';

export const lazyRoute = createLazyRoute(PEOPLE_PATH)({
  component: withNamespace('company-papers', companyPapersStrings, PeoplePage),
});
