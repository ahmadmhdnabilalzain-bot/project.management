import { CheckIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { HANDOVER_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'handover',
  moduleId: 'handover',
  labelKey: 'nav.handover',
  icon: CheckIcon,
  to: '/projects/$projectId/handover',
  scope: 'project',
  descriptionKey: 'section.handover',
  requiredPermission: HANDOVER_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
