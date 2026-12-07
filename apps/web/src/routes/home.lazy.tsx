import { createLazyRoute } from '@tanstack/react-router';
import { MyWorkPage } from '../features/dashboard/my-work-page';
import { withNamespace } from '../i18n/lazy-namespace';
import arDashboard from '../locales/ar/dashboard.json';
import enDashboard from '../locales/en/dashboard.json';

/** Loaded on demand: the page's code and its strings are their own chunk, not part of the initial bundle. */
export const homeLazyRoute = createLazyRoute('/')({
  component: withNamespace('dashboard', { en: enDashboard, ar: arDashboard }, MyWorkPage),
});
