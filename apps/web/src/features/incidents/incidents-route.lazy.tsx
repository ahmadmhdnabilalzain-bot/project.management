import { createLazyRoute } from '@tanstack/react-router';
import { IncidentsPage } from './incidents-page';
import { withIncidentStrings } from './page-strings';

/** Loaded on demand: the page and its strings are their own chunk, not part of the initial bundle. */
export const lazyRoute = createLazyRoute('/projects/$projectId/incidents')({
  component: withIncidentStrings(IncidentsPage),
});
