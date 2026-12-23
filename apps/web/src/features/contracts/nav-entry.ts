import { ContractIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { REGISTER_PATH } from './paths';

// No permission: the register's routes answer every participant of the project with the headers, so
// the entry never leads to a page that is empty by rule.
export const navEntry: NavEntry = {
  id: 'contracts',
  moduleId: 'contracts',
  labelKey: 'nav.contracts',
  icon: ContractIcon,
  to: REGISTER_PATH,
  scope: 'project',
  descriptionKey: 'section.contracts',
  order: NAV_ORDER.module,
};
