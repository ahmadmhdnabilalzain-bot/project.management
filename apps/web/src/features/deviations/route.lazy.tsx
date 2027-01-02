import { createLazyRoute } from '@tanstack/react-router';
import { withDeviationStrings } from './namespace';
import { RegisterPage } from './register-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/deviations')({
  component: withDeviationStrings(RegisterPage),
});
