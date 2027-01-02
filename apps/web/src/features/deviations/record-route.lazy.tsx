import { createLazyRoute } from '@tanstack/react-router';
import { DeviationPage } from './deviation-page';
import { withDeviationStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/deviations/$deviationId')({
  component: withDeviationStrings(DeviationPage),
});
