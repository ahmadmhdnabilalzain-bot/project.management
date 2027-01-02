import { NcrIcon, SnagIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: readonly NavEntry[] = [
  {
    id: 'ncrs',
    moduleId: 'quality',
    labelKey: 'nav.ncrs',
    icon: NcrIcon,
    to: '/projects/$projectId/ncrs',
    scope: 'project',
    descriptionKey: 'section.ncrs',
    requiredPermission: 'ncr:view',
    order: NAV_ORDER.module,
  },
  {
    id: 'snags',
    moduleId: 'quality',
    labelKey: 'nav.snags',
    icon: SnagIcon,
    to: '/projects/$projectId/snags',
    scope: 'project',
    descriptionKey: 'section.snags',
    requiredPermission: 'snag:view',
    order: NAV_ORDER.module,
  },
];
