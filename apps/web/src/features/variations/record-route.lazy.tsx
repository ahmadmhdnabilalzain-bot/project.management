import { createLazyRoute } from '@tanstack/react-router';
import { withVariationStrings } from './namespace';
import { VariationPage } from './variation-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/variations/$variationId')({
  component: withVariationStrings(VariationPage),
});
