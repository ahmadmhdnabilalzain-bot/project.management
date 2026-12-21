import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import arQuality from '../../locales/ar/quality.json';
import enQuality from '../../locales/en/quality.json';
import { InspectionsPage } from './inspections-page';

/** Loaded on demand: the page and its strings are their own chunk, not part of the initial bundle. */
export const lazyRoute = createLazyRoute('/projects/$projectId/quality')({
  component: withNamespace('quality', { en: enQuality, ar: arQuality }, InspectionsPage),
});
