import { SlidersIcon, WeatherIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { SITE_PERMISSIONS } from './permissions';

export const navEntry: readonly NavEntry[] = [
  {
    id: 'site-weather',
    moduleId: 'site',
    labelKey: 'nav.siteWeather',
    icon: WeatherIcon,
    to: '/projects/$projectId/site/weather',
    scope: 'project',
    descriptionKey: 'section.siteWeather',
    requiredPermission: SITE_PERMISSIONS.view,
    order: NAV_ORDER.module,
  },
  {
    id: 'site-settings',
    moduleId: 'site',
    labelKey: 'nav.siteSettings',
    icon: SlidersIcon,
    to: '/projects/$projectId/site/settings',
    scope: 'project',
    descriptionKey: 'section.siteSettings',
    requiredPermission: SITE_PERMISSIONS.view,
    order: NAV_ORDER.module,
  },
];
