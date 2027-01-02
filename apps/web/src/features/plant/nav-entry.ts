import { CraneIcon } from '../../components/ui/icons';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { REGISTER_PATH } from './paths';
import { PLANT_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'plant',
  moduleId: 'plant',
  labelKey: 'nav.plant',
  icon: CraneIcon,
  to: REGISTER_PATH,
  scope: 'project',
  descriptionKey: 'section.plant',
  requiredPermission: [PLANT_PERMISSIONS.view, PLANT_PERMISSIONS.certificates],
  order: NAV_ORDER.module,
};
