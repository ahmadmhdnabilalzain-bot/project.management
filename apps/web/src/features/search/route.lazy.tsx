import { createLazyRoute } from '@tanstack/react-router';
import arSearch from '../../locales/ar/search.json';
import enSearch from '../../locales/en/search.json';
import { withNamespace } from '../../i18n/lazy-namespace';
import { SearchPage } from './search-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/search')({
  component: withNamespace('search', { en: enSearch, ar: arSearch }, SearchPage),
});
