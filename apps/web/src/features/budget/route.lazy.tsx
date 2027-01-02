import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { BudgetPage } from './budget-page';
import { budgetStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/budget')({
  component: withNamespace('budget', budgetStrings, BudgetPage),
});
