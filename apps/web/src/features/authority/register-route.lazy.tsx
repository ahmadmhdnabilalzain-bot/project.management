import { createLazyRoute } from '@tanstack/react-router';
import { RegisterPage } from './register-page';
import { withAuthorityStrings } from './page-strings';

/** Loaded on demand, with its strings. */
export const lazyRoute = createLazyRoute('/projects/$projectId/authorities')({
  component: withAuthorityStrings(RegisterPage),
});
