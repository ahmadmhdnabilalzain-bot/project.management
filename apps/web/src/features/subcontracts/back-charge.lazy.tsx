import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { BackChargePage } from './back-charge-page';
import { subcontractStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/back-charges/$backChargeId')({
  component: withNamespace('subcontracts', subcontractStrings, BackChargePage),
});
