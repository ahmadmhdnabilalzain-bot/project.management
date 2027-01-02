import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { companyPapersStrings } from './namespace';
import { PERSON_PATH } from './paths';
import { PersonPage } from './person-page';

export const lazyRoute = createLazyRoute(PERSON_PATH)({
  component: withNamespace('company-papers', companyPapersStrings, PersonPage),
});
