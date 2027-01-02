import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { siteStockStrings } from './namespace';
import { StockPage } from './stock-page';

/** Loaded on demand: the page and its strings are their own chunk, not part of the initial bundle. */
export const lazyRoute = createLazyRoute('/projects/$projectId/site-stock')({
  component: withNamespace('siteStock', siteStockStrings, StockPage),
});
