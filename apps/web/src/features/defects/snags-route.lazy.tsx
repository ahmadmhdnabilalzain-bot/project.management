import { createLazyRoute } from '@tanstack/react-router';
import { withDefectStrings } from './page-strings';
import { SnagsPage } from './snags-page';

/** Loaded on demand: the page and its strings are their own chunk. */
export const lazyRoute = createLazyRoute('/projects/$projectId/snags')({
  component: withDefectStrings(SnagsPage),
});
