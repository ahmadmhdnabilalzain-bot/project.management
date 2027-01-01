import { ProgrammeIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { PROGRAMME_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'programme',
  moduleId: 'programme',
  labelKey: 'nav.programme',
  icon: ProgrammeIcon,
  to: '/projects/$projectId/programme',
  scope: 'project',
  descriptionKey: 'section.programme',
  requiredPermission: PROGRAMME_PERMISSIONS.view,
  order: NAV_ORDER.module,
  // In the demo build the real programme stands where the example page stood.
  replaces: 'showcase.site.programme',
};
