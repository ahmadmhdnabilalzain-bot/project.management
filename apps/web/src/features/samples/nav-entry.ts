import { SwatchIcon } from '../../components/ui/icons';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'approved-samples',
  moduleId: 'samples',
  labelKey: 'nav.approvedSamples',
  icon: SwatchIcon,
  to: '/projects/$projectId/samples',
  scope: 'project',
  descriptionKey: 'section.approvedSamples',
  requiredPermission: 'approved_sample:view',
  order: NAV_ORDER.module,
};
