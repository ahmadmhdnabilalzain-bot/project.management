import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import arBlockers from '../../locales/ar/blockers.json';
import enBlockers from '../../locales/en/blockers.json';
import { BlockersPage } from './blockers-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/blockers')({
  component: withNamespace('blockers', { en: enBlockers, ar: arBlockers }, BlockersPage),
});
