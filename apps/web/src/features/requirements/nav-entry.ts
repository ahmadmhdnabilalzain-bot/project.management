import { ChecklistIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { REQUIREMENT_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'required-submittals',
  moduleId: 'document-control',
  labelKey: 'nav.requiredSubmittals',
  icon: ChecklistIcon,
  to: '/projects/$projectId/document-control/required-submittals',
  scope: 'project',
  descriptionKey: 'section.requiredSubmittals',
  requiredPermission: REQUIREMENT_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
