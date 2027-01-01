import { SnagIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: readonly NavEntry[] = [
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
