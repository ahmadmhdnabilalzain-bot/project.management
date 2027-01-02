import { QUALITY_PERMISSIONS } from '@pm/contracts';
import { ClipboardCheckIcon, PackageIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: readonly NavEntry[] = [
  {
    id: 'quality',
    moduleId: 'quality',
    labelKey: 'nav.quality',
    icon: ClipboardCheckIcon,
    to: '/projects/$projectId/quality',
    scope: 'project',
    descriptionKey: 'section.quality',
    requiredPermission: QUALITY_PERMISSIONS.viewInspections,
    order: NAV_ORDER.module,
  },
  // Its own entry: a storekeeper holds the material rights and none of the work inspections'.
  {
    id: 'material-inspections',
    moduleId: 'quality',
    labelKey: 'nav.materialInspections',
    icon: PackageIcon,
    to: '/projects/$projectId/quality/materials',
    scope: 'project',
    descriptionKey: 'section.materialInspections',
    requiredPermission: QUALITY_PERMISSIONS.viewMaterialInspections,
    order: NAV_ORDER.module,
  },
];
