import { SubcontractIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { SUBCONTRACTS_PATH } from './paths';

export const navEntry: readonly NavEntry[] = [
  {
    moduleId: 'subcontracts',
    scope: 'project',
    id: 'subcontracts',
    icon: SubcontractIcon,
    labelKey: 'nav.subcontracts',
    descriptionKey: 'section.subcontracts',
    to: SUBCONTRACTS_PATH,
    requiredPermission: 'subcontract:view',
    order: NAV_ORDER.module,
  },
];
