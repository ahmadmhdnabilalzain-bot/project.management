import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { ContractPage } from './contract-page';
import { contractStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/contracts/$contractId')({
  component: withNamespace('contracts', contractStrings, ContractPage),
});
