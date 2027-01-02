import { createLazyRoute } from '@tanstack/react-router';
import { IncidentPage } from './incident-page';
import { withIncidentStrings } from './page-strings';

/** Loaded on demand: the page and its strings are their own chunk, not part of the initial bundle. */
export const lazyRoute = createLazyRoute('/projects/$projectId/incidents/$incidentId')({
  component: withIncidentStrings(IncidentPage),
});
