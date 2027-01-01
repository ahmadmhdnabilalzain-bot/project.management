import { SearchIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

/** Beside the sections whose records it searches: what is found follows the person's rights. */
export const navEntry: NavEntry = {
  id: 'search',
  moduleId: 'project-structure',
  labelKey: 'nav.search',
  icon: SearchIcon,
  to: '/projects/$projectId/search',
  scope: 'project',
  descriptionKey: 'section.search',
  needsSection: true,
  order: NAV_ORDER.module,
};
