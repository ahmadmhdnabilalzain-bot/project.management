import { ContractIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { REGISTER_PATH } from './paths';
import { CONTRACT_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'contracts',
  moduleId: 'contracts',
  labelKey: 'nav.contracts',
  icon: ContractIcon,
  to: REGISTER_PATH,
  scope: 'project',
  descriptionKey: 'section.contracts',
  requiredPermission: CONTRACT_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
