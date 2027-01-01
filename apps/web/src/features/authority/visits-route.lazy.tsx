import { createLazyRoute } from '@tanstack/react-router';
import { VisitsPage } from './visits-page';
import { withAuthorityStrings } from './page-strings';

/** Loaded on demand, with its strings. */
export const lazyRoute = createLazyRoute('/projects/$projectId/authorities/visits')({
  component: withAuthorityStrings(VisitsPage),
});
