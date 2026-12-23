import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import arDashboard from '../../locales/ar/dashboard.json';
import enDashboard from '../../locales/en/dashboard.json';
import { HomePage } from './home-page';

export const lazyRoute = createLazyRoute('/')({
  component: withNamespace('dashboard', { en: enDashboard, ar: arDashboard }, HomePage),
});
