import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import arDashboard from '../../locales/ar/dashboard.json';
import enDashboard from '../../locales/en/dashboard.json';
import { ProjectDashboardPage } from './project-dashboard-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/dashboard')({
  component: withNamespace('dashboard', { en: enDashboard, ar: arDashboard }, ProjectDashboardPage),
});
