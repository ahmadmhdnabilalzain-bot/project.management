import { CheckIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { ACTION_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'meeting-actions',
  moduleId: 'site',
  labelKey: 'nav.meetingActions',
  icon: CheckIcon,
  to: '/projects/$projectId/meeting-actions',
  scope: 'project',
  descriptionKey: 'section.meetingActions',
  requiredPermission: ACTION_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
