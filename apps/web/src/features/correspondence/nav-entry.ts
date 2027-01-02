import { LetterIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { CORRESPONDENCE_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'correspondence',
  moduleId: 'document-control',
  labelKey: 'nav.correspondence',
  icon: LetterIcon,
  to: '/projects/$projectId/document-control/correspondence',
  scope: 'project',
  descriptionKey: 'section.correspondence',
  requiredPermission: CORRESPONDENCE_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
