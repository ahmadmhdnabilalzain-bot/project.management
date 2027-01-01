import { createLazyRoute } from '@tanstack/react-router';
import { InspectionsPage } from './inspections-page';
import { withQualityStrings } from './page-strings';

/** Loaded on demand: the page and its strings are their own chunk, not part of the initial bundle. */
export const lazyRoute = createLazyRoute('/projects/$projectId/quality')({
  component: withQualityStrings(InspectionsPage),
});
