import { createLazyRoute } from '@tanstack/react-router';
import { VisitPage } from './visit-page';
import { withAuthorityStrings } from './page-strings';

/** Loaded on demand, with its strings. */
export const lazyRoute = createLazyRoute('/projects/$projectId/authorities/visits/$inspectionId')({
  component: withAuthorityStrings(VisitPage),
});
