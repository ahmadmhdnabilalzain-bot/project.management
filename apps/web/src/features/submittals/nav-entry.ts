import { DOCUMENT_CONTROL_PERMISSIONS } from '@pm/contracts';
import { SubmittalIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'submittals',
  moduleId: 'document-control',
  labelKey: 'nav.submittals',
  icon: SubmittalIcon,
  to: '/projects/$projectId/document-control/submittals',
  scope: 'project',
  descriptionKey: 'section.submittals',
  requiredPermission: DOCUMENT_CONTROL_PERMISSIONS.viewSubmittals,
  order: NAV_ORDER.module,
};
