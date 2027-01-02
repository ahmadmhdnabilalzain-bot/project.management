import { GateIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { ATTENDANCE_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'attendance',
  moduleId: 'attendance',
  labelKey: 'nav.attendance',
  icon: GateIcon,
  to: '/projects/$projectId/attendance',
  scope: 'project',
  descriptionKey: 'section.attendance',
  requiredPermission: ATTENDANCE_PERMISSIONS.headcount,
  order: NAV_ORDER.module,
};
