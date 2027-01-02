import { BondIcon, InsuranceIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { BONDS_PATH, INSURANCE_PATH } from './paths';
import { SECURITY_PERMISSIONS } from './permissions';

const shared = { moduleId: 'securities', scope: 'project' } as const;

/** Two entries: a role may hold one register and not the other. */
export const navEntry: readonly NavEntry[] = [
  {
    ...shared,
    id: 'bonds',
    icon: BondIcon,
    labelKey: 'nav.bonds',
    descriptionKey: 'section.bonds',
    to: BONDS_PATH,
    requiredPermission: SECURITY_PERMISSIONS.viewBonds,
    order: NAV_ORDER.module,
  },
  {
    ...shared,
    id: 'insurance',
    icon: InsuranceIcon,
    labelKey: 'nav.insurance',
    descriptionKey: 'section.insurance',
    to: INSURANCE_PATH,
    requiredPermission: SECURITY_PERMISSIONS.viewPolicies,
    order: NAV_ORDER.module,
  },
];
