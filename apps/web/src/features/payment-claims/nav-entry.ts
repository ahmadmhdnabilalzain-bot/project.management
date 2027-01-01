import { ContractIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { REGISTER_PATH } from './paths';
import { CLAIM_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'payment-claims',
  moduleId: 'payment-claims',
  labelKey: 'nav.paymentClaims',
  icon: ContractIcon,
  to: REGISTER_PATH,
  scope: 'project',
  descriptionKey: 'section.paymentClaims',
  requiredPermission: CLAIM_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
