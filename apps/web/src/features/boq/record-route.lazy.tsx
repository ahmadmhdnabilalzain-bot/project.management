import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { BillPage } from './bill-page';
import { boqStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/boq/$billId')({
  component: withNamespace('boq', boqStrings, BillPage),
});
