import { DOCUMENT_CONTROL_PERMISSIONS } from '@pm/contracts';
import { SheetIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'document-control',
  moduleId: 'document-control',
  labelKey: 'nav.documentControl',
  icon: SheetIcon,
  to: '/projects/$projectId/document-control',
  scope: 'project',
  descriptionKey: 'section.documentControl',
  requiredPermission: DOCUMENT_CONTROL_PERMISSIONS.viewRegister,
  order: NAV_ORDER.module,
};
