import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { SubcontractsPage } from './register-page';
import { subcontractStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/subcontracts')({
  component: withNamespace('subcontracts', subcontractStrings, SubcontractsPage),
});
