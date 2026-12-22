import { QUALITY_PERMISSIONS } from '@pm/contracts';
import { ClipboardCheckIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'quality',
  moduleId: 'quality',
  labelKey: 'nav.quality',
  icon: ClipboardCheckIcon,
  to: '/projects/$projectId/quality',
  scope: 'project',
  descriptionKey: 'section.quality',
  requiredPermission: QUALITY_PERMISSIONS.viewInspections,
  order: NAV_ORDER.module,
};
