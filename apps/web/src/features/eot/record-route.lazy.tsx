import { createLazyRoute } from '@tanstack/react-router';
import { ClaimPage } from './claim-page';
import { withEotStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/eot-claims/$eotClaimId')({
  component: withEotStrings(ClaimPage),
});
