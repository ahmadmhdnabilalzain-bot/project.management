import { BudgetIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { BUDGET_PATH } from './paths';
import { BUDGET_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'budget',
  moduleId: 'budget',
  labelKey: 'nav.budget',
  icon: BudgetIcon,
  to: BUDGET_PATH,
  scope: 'project',
  descriptionKey: 'section.budget',
  requiredPermission: BUDGET_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
