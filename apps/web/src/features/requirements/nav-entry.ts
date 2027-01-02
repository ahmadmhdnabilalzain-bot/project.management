import { RequirementIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { REGISTER_PATH } from './paths';
import { REQUIREMENT_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'requirements',
  moduleId: 'document-control',
  labelKey: 'nav.requirements',
  icon: RequirementIcon,
  to: REGISTER_PATH,
  scope: 'project',
  descriptionKey: 'section.requirements',
  requiredPermission: REQUIREMENT_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
