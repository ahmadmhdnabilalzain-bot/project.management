import { FormIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { FORM_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'forms',
  moduleId: 'forms',
  labelKey: 'nav.forms',
  icon: FormIcon,
  to: '/projects/$projectId/forms',
  scope: 'project',
  descriptionKey: 'section.forms',
  requiredPermission: [FORM_PERMISSIONS.view, FORM_PERMISSIONS.create],
  order: NAV_ORDER.module,
};
