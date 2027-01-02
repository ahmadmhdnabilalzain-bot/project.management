import { NAV_ORDER, type NavEntry, type NavGroup } from '../../shell/nav-registry';
import { PayRunIcon } from './icons';
import { PAY_RUNS_PATH } from './paths';

/**
 * The group of the company's own pages, declared by `company-papers` too: one id, one heading.
 */
const GROUP: NavGroup = {
  id: 'company-papers',
  order: NAV_ORDER.module + 500,
  label: { en: 'Company and staff', ar: 'الشركة والعاملون' },
};

export const navEntry: readonly NavEntry[] = [
  {
    id: 'company-pay-runs',
    moduleId: 'payroll',
    group: GROUP,
    label: { en: 'Pay runs', ar: 'مسيرات الرواتب' },
    icon: PayRunIcon,
    to: PAY_RUNS_PATH,
    scope: 'app',
    companyPermission: 'payroll:view',
    order: GROUP.order + 1,
  },
];
