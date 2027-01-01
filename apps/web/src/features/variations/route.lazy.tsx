import { createLazyRoute } from '@tanstack/react-router';
import { withVariationStrings } from './namespace';
import { RegisterPage } from './register-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/variations')({
  component: withVariationStrings(RegisterPage),
});
