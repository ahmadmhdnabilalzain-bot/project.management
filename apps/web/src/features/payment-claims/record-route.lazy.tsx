import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { ClaimPage } from './claim-page';
import { claimStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/payment-claims/$claimId')({
  component: withNamespace('payment-claims', claimStrings, ClaimPage),
});
