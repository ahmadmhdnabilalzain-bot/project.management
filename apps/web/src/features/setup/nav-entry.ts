import { BuildingIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'set-up',
  moduleId: 'tenancy',
  labelKey: 'nav.setUp',
  icon: BuildingIcon,
  to: '/set-up/companies',
  scope: 'app',
  companyPermission: 'organisation:view',
  order: NAV_ORDER.system - 1,
};
