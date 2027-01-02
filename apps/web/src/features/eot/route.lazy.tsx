import { createLazyRoute } from '@tanstack/react-router';
import { withEotStrings } from './namespace';
import { RegisterPage } from './register-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/eot-claims')({
  component: withEotStrings(RegisterPage),
});
