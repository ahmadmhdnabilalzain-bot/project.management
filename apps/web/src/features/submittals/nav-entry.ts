import { SubmittalIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { SUBMITTAL_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'submittals',
  moduleId: 'document-control',
  labelKey: 'nav.submittals',
  icon: SubmittalIcon,
  to: '/projects/$projectId/document-control/submittals',
  scope: 'project',
  descriptionKey: 'section.submittals',
  requiredPermission: SUBMITTAL_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
