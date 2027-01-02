import { createLazyRoute } from '@tanstack/react-router';
import { withHseStrings } from './page-strings';
import { PermitsPage } from './permits-page';

/** Loaded on demand: the page and its strings are their own chunk, not part of the initial bundle. */
export const lazyRoute = createLazyRoute('/projects/$projectId/permits')({
  component: withHseStrings(PermitsPage),
});
