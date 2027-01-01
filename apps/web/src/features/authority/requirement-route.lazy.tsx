import { createLazyRoute } from '@tanstack/react-router';
import { RequirementPage } from './requirement-page';
import { withAuthorityStrings } from './page-strings';

/** Loaded on demand, with its strings. */
export const lazyRoute = createLazyRoute(
  '/projects/$projectId/authorities/requirements/$requirementId',
)({
  component: withAuthorityStrings(RequirementPage),
});
