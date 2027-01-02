import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { SubcontractPage } from './subcontract-page';
import { subcontractStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/subcontracts/$contractId')({
  component: withNamespace('subcontracts', subcontractStrings, SubcontractPage),
});
