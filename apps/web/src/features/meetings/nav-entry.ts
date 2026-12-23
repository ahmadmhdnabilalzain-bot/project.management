import { CalendarIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { MEETING_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'meetings',
  moduleId: 'site',
  labelKey: 'nav.meetings',
  icon: CalendarIcon,
  to: '/projects/$projectId/meetings',
  scope: 'project',
  descriptionKey: 'section.meetings',
  requiredPermission: MEETING_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
